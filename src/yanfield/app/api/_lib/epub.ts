/**
 * EPUB 导出：把作品/卷/章打包为 EPUB 3（附 EPUB 2 NCX 兜底），零原生依赖（jszip 打进 bundle）。
 * 结构：mimetype（STORE 首位）+ container.xml + OEBPS（OPF/nav/NCX/样式/扉页/卷页/章节）。
 * 正文来自 TipTap 的 HTML，这里做 XML 规范化（自闭合空元素、裸 & 转义）。
 */
import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import type { Chapter, Novel, Volume } from "@/lib/types";
import { looksLikeHtml, textToHtml } from "./text";
import { dateStamp, safeFileName, type ExportScope } from "./export";

export interface EpubVolumeGroup {
  volume: Volume;
  chapters: Chapter[];
}

export interface EpubInput {
  novel: Novel;
  scope: ExportScope;
  volumes: EpubVolumeGroup[];
  looseChapters: Chapter[];
}

export interface EpubResult {
  body: Uint8Array;
  fileName: string;
  contentType: string;
}

const SCOPE_LABEL: Record<ExportScope, string> = { book: "全书", volume: "分卷", chapter: "单章" };

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** TipTap HTML → XHTML：空元素自闭合，裸 & 转义（保留已有实体）。 */
function toXhtml(html: string): string {
  const source = looksLikeHtml(html) ? html : textToHtml(html);
  return source
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;")
    .replace(/<(br|hr|img|input|col|area|base|embed|source|track|wbr)\b([^>]*?)\s*\/?>/gi, (_m, tag: string, attrs: string) => `<${tag.toLowerCase()}${attrs.replace(/\s+$/, "")} />`);
}

function xhtmlPage(title: string, body: string, cssHref = "style.css"): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN" lang="zh-CN">
<head><title>${escapeXml(title)}</title><link rel="stylesheet" type="text/css" href="${cssHref}"/></head>
<body>${body}</body>
</html>
`;
}

const STYLE_CSS = `body { font-family: "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", SimSun, serif; line-height: 1.85; margin: 2.2em 1.6em; color: #201d18; }
h1 { font-size: 1.35em; font-weight: 700; margin: 0 0 1.2em; line-height: 1.4; }
h2 { font-size: 1.15em; margin: 1.4em 0 .8em; }
h3 { font-size: 1.05em; margin: 1.2em 0 .6em; }
p { margin: 0 0 .9em; text-indent: 2em; }
blockquote { margin: 1em 0; padding: .2em 1em; border-left: .22em solid #b5462f; color: #55504a; }
blockquote p { text-indent: 0; }
ul, ol { margin: .8em 0; padding-left: 1.6em; }
li { margin: .3em 0; }
li p { text-indent: 0; margin: 0; }
hr { border: none; border-top: 1px solid #d6c9b0; margin: 1.6em 3em; }
mark { background: #f3e2b3; padding: 0 .15em; }
.title-page { text-align: center; margin-top: 4em; }
.title-page h1 { font-size: 1.8em; }
.title-page .meta { color: #77706a; margin-top: 1em; text-indent: 0; }
.title-page .synopsis { margin-top: 2.4em; text-align: left; text-indent: 2em; color: #55504a; }
.volume-page { text-align: center; margin-top: 5em; }
.volume-page .summary { margin-top: 1.6em; color: #77706a; text-indent: 0; }
`;

interface SpineItem { id: string; href: string; title: string; children?: SpineItem[] }

export async function buildEpub(input: EpubInput): Promise<EpubResult> {
  const { novel, scope, volumes, looseChapters } = input;
  const bookUuid = randomUUID();
  const zip = new JSZip();
  // mimetype 必须第一个且不压缩
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file("META-INF/container.xml", `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`);

  const oebps = zip.folder("OEBPS")!;
  oebps.file("style.css", STYLE_CSS);

  const manifest: string[] = [];
  const spine: string[] = [];
  const toc: SpineItem[] = [];
  let pageSeq = 0;
  const addPage = (id: string, title: string, body: string): string => {
    const href = `${id}.xhtml`;
    oebps.file(href, xhtmlPage(title, body));
    manifest.push(`<item id="${id}" href="${href}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${id}"/>`);
    pageSeq++;
    return href;
  };

  // 扉页
  const metaLines: string[] = [];
  if (novel.author) metaLines.push(escapeXml(novel.author));
  if (novel.genre) metaLines.push(escapeXml(novel.genre));
  const synopsis = novel.synopsis.trim();
  const titleHref = addPage("title-page", novel.title, `<div class="title-page">
<h1>${escapeXml(novel.title)}</h1>
${novel.subtitle ? `<p class="meta">${escapeXml(novel.subtitle)}</p>` : ""}
${metaLines.length ? `<p class="meta">${metaLines.join(" · ")}</p>` : ""}
${synopsis ? `<p class="synopsis">${escapeXml(synopsis).replace(/\n+/g, "</p><p class=\"synopsis\">")}</p>` : ""}
</div>`);

  const chapterPage = (chapter: Chapter): SpineItem => {
    const id = `ch-${pageSeq}-${chapter.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const href = addPage(id, chapter.title, `<h1>${escapeXml(chapter.title)}</h1>\n${toXhtml(chapter.content)}`);
    return { id, href, title: chapter.title };
  };

  if (scope === "chapter") {
    const chapter = volumes.flatMap((group) => group.chapters)[0] ?? looseChapters[0];
    if (chapter) toc.push(chapterPage(chapter));
  } else {
    for (const group of volumes) {
      const volId = `vol-${pageSeq}-${group.volume.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
      const summary = group.volume.summary.trim();
      const href = addPage(volId, group.volume.title, `<div class="volume-page">
<h1>${escapeXml(group.volume.title)}</h1>
${summary ? `<p class="summary">${escapeXml(summary).replace(/\n+/g, "<br/>")}</p>` : ""}
</div>`);
      const children = group.chapters.map(chapterPage);
      toc.push({ id: volId, href, title: group.volume.title, children });
    }
    if (looseChapters.length > 0) {
      const children = looseChapters.map(chapterPage);
      if (scope === "book" && volumes.length > 0) {
        const volId = `vol-loose-${pageSeq}`;
        const href = addPage(volId, "未分卷章节", `<div class="volume-page"><h1>未分卷章节</h1></div>`);
        toc.push({ id: volId, href, title: "未分卷章节", children });
      } else {
        toc.push(...children);
      }
    }
  }

  // EPUB 3 nav
  const navLi = (items: SpineItem[]): string =>
    items.map((item) => `<li><a href="${item.href}">${escapeXml(item.title)}</a>${item.children?.length ? `<ol>${navLi(item.children)}</ol>` : ""}</li>`).join("\n");
  oebps.file("nav.xhtml", xhtmlPage("目录", `<nav epub:type="toc" id="toc"><h1>目录</h1><ol>
<li><a href="${titleHref}">${escapeXml(novel.title)}</a></li>
${navLi(toc)}
</ol></nav>`));
  manifest.push(`<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`);

  // EPUB 2 NCX 兜底
  let playOrder = 1;
  const navPoint = (items: SpineItem[]): string =>
    items.map((item) => `<navPoint id="np-${item.id}" playOrder="${playOrder++}"><navLabel><text>${escapeXml(item.title)}</text></navLabel><content src="${item.href}"/>${item.children?.length ? navPoint(item.children) : ""}</navPoint>`).join("\n");
  oebps.file("toc.ncx", `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="urn:uuid:${bookUuid}"/></head>
<docTitle><text>${escapeXml(novel.title)}</text></docTitle>
<navMap>
<navPoint id="np-title" playOrder="${playOrder++}"><navLabel><text>${escapeXml(novel.title)}</text></navLabel><content src="${titleHref}"/></navPoint>
${navPoint(toc)}
</navMap>
</ncx>
`);
  manifest.push(`<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`);
  manifest.push(`<item id="css" href="style.css" media-type="text/css"/>`);

  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  oebps.file("content.opf", `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="zh-CN">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="book-id">urn:uuid:${bookUuid}</dc:identifier>
<dc:title>${escapeXml(novel.title)}</dc:title>
<dc:language>zh-CN</dc:language>
${novel.author ? `<dc:creator>${escapeXml(novel.author)}</dc:creator>` : ""}
${novel.genre ? `<dc:subject>${escapeXml(novel.genre)}</dc:subject>` : ""}
${synopsis ? `<dc:description>${escapeXml(synopsis)}</dc:description>` : ""}
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
${manifest.join("\n")}
</manifest>
<spine toc="ncx">
${spine.join("\n")}
</spine>
</package>
`);

  const body = await zip.generateAsync({ type: "uint8array", mimeType: "application/epub+zip", compression: "DEFLATE" });
  return {
    body,
    fileName: `${safeFileName(novel.title)}-${SCOPE_LABEL[scope]}-${dateStamp()}.epub`,
    contentType: "application/epub+zip",
  };
}