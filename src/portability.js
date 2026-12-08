import MarkdownIt from 'markdown-it';
import { readZip } from './zip.js';

const markdownParser = new MarkdownIt({ html: false, linkify: true });
const markdownExtension = /\.(?:md|markdown|mdown)$/i;
const mebibyte = 1024 * 1024;
const maxNoteSourceBytes = 2 * mebibyte;
const maxNotePayloadBytes = 7 * mebibyte;
const maxImportPayloadBytes = 60 * mebibyte;
const maxArchiveSourceBytes = 20 * mebibyte;
const maxAttachmentBytes = 10 * mebibyte;
const maxArchiveAssetBytes = 20 * mebibyte;
const maxArchiveEntries = 10_000;
const maxImportNotes = 5_000;
const maxImportFolders = 2_000;
const inlineMarks = {
  em_open: 'italic',
  s_open: 'strike',
  strong_open: 'bold',
};

function calloutKind(kind = 'note') {
  const name = kind.toLowerCase();
  if (name === 'tip') return 'tip';
  if (['warning', 'caution', 'important'].includes(name)) return 'warning';
  return 'note';
}

function sourceLine(state, line) {
  return state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]).trimEnd();
}

function containerOpening(source, nextSource = '') {
  const callout = /^(?::::callout(?:\s+(note|info|tip|warning))?|<callout>)$/i.exec(source);
  if (callout) return { type: 'callout', close: source.startsWith(':') ? /^:::\s*$/ : /^<\/callout>\s*$/i,
    attrs: { kind: calloutKind(callout[1]) }, lineCount: 1 };

  const directive = /^:::details(?:\s+(\[open\]))?(?:\s+(.*))?$/i.exec(source);
  if (directive) return { type: 'details', close: /^:::\s*$/, attrs: { open: Boolean(directive[1]) },
    summary: directive[2] || '', lineCount: 1 };

  const details = /^<details(?:\s+(open))?>\s*(.*)$/i.exec(source);
  if (!details) return null;
  const summary = /^<summary>(.*)<\/summary>\s*$/i.exec(details[2] || nextSource);
  if (!summary) return null;
  return { type: 'details', close: /^<\/details>\s*$/i, attrs: { open: Boolean(details[1]) },
    summary: summary[1], lineCount: details[2] ? 1 : 2 };
}

function markdownContainers(state, start, end, silent) {
  if (state.sCount[start] - state.blkIndent >= 4) return false;
  const followingLine = line => line + 1 < end ? sourceLine(state, line + 1) : '';
  const opening = containerOpening(sourceLine(state, start), followingLine(start));
  if (!opening) return false;
  const closers = [opening.close];
  let fence = null;
  let line = start + opening.lineCount;
  while (line < end && closers.length) {
    if (state.sCount[line] < state.blkIndent && !state.isEmpty(line)) break;
    // Guard malformed nested directives from repeatedly scanning the entire document.
    state.env.containerBudget ??= state.lineMax * 24 + 256;
    if (--state.env.containerBudget < 0) break;
    const source = sourceLine(state, line);
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(source);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length && !fenceMatch[2].trim()) fence = null;
    } else if (fenceMatch) {
      fence = fenceMatch[1];
    } else if (closers.at(-1).test(source)) {
      closers.pop();
    } else {
      const nested = containerOpening(source, followingLine(line));
      if (nested) {
        closers.push(nested.close);
        line += nested.lineCount - 1;
      }
    }
    if (closers.length) line++;
  }
  if (closers.length) return false;
  if (silent) return true;

  const openToken = state.push(`${opening.type}_open`, '', 1);
  openToken.meta = opening.attrs;
  if (opening.type === 'details') {
    const summary = state.push('inline', '', 0);
    summary.content = opening.summary;
    summary.children = [];
  }
  const previousEnd = state.lineMax;
  state.lineMax = line;
  state.md.block.tokenize(state, start + opening.lineCount, line);
  state.lineMax = previousEnd;
  state.push(`${opening.type}_close`, '', -1);
  state.line = line + 1;
  return true;
}

markdownParser.block.ruler.before('html_block', 'solace_container', markdownContainers, { alt: ['paragraph', 'blockquote', 'list'] });

function textNode(text, marks = []) {
  return marks.length ? { type: 'text', text, marks } : { type: 'text', text };
}

function plainInline(tokens = []) {
  return tokens.map(token => {
    if (token.type === 'softbreak' || token.type === 'hardbreak') return ' ';
    if (token.type === 'image') return plainInline(token.children);
    return token.content;
  }).join('');
}

function allowedHref(href) {
  if (typeof href !== 'string') return null;
  if (/^#note\/[a-z\d._~%:-]+$/i.test(href)) return href;
  if (/^\/api\/media\/[a-z\d_-]+(?:\?download=1)?$/i.test(href)) return href;
  if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(href)) return null;
  try {
    return new URL(href).href;
  } catch {
    return null;
  }
}

function importInline(tokens, resolveLink, skipped) {
  const marks = [];
  const content = [];
  for (const token of tokens) {
    if (inlineMarks[token.type]) {
      marks.push({ type: inlineMarks[token.type] });
    } else if (token.type === 'link_open') {
      const source = token.attrGet('href');
      const href = allowedHref(source) || resolveLink?.(source);
      if (!href && source) skipped.add(`Link target could not be imported: ${source}`);
      marks.push(href ? { type: 'link', attrs: { href } } : { unresolvedLink: source });
    } else if (token.nesting === -1) {
      const closed = marks.pop();
      if (closed?.unresolvedLink) content.push(textNode(` (${closed.unresolvedLink})`));
    } else if (token.type === 'hardbreak') {
      content.push({ type: 'hardBreak' });
    } else if (token.type === 'softbreak') {
      content.push(textNode(' ', marks.filter(mark => mark.type)));
    } else if (token.type === 'code_inline' && token.content) {
      content.push(textNode(token.content, [{ type: 'code' }]));
    } else if (token.type === 'image') {
      const source = token.attrGet('src');
      const href = allowedHref(source);
      const label = plainInline(token.children).trim() || 'Image';
      if (/^https?:/i.test(href || '')) {
        content.push(textNode(label, [{ type: 'link', attrs: { href } }]));
        skipped.add('External images were preserved as links.');
      } else {
        content.push(textNode(`${label}${source ? ` (${source})` : ''}`));
        skipped.add('Local images were preserved as text references.');
      }
    } else if (token.content) {
      content.push(textNode(token.content, marks.filter(mark => mark.type)));
    }
  }
  return content;
}

function paragraph(content = []) {
  return { type: 'paragraph', content };
}

function ensureParagraph(blocks) {
  return blocks[0]?.type === 'paragraph' ? blocks : [paragraph(), ...blocks];
}

function validTaskDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function extractTaskDate(content) {
  const tail = content.at(-1);
  if (tail?.type !== 'text' || tail.marks?.length) return null;
  // Obsidian Tasks also uses this trailing due-date marker.
  const marker = /(?:^|[\t ]+)📅[\t ]+(\d{4}-\d{2}-\d{2})[\t ]*$/u.exec(tail.text);
  if (!marker || !validTaskDate(marker[1])) return null;
  tail.text = tail.text.slice(0, marker.index);
  if (!tail.text) content.pop();
  return marker[1];
}

function classifyListItem(blocks) {
  const content = blocks[0]?.type === 'paragraph' && blocks[0].content;
  const first = content?.[0];
  const task = first?.type === 'text' && /^\[([ xX])\](?:[\t ]+|$)/.exec(first.text);
  if (!task) return { type: 'listItem', content: ensureParagraph(blocks) };
  first.text = first.text.slice(task[0].length);
  if (!first.text) content.shift();
  const attrs = { checked: task[1] !== ' ' };
  const dueDate = extractTaskDate(content);
  if (dueDate) attrs.dueDate = dueDate;
  return { type: 'taskItem', attrs, content: blocks };
}

function importAdmonition(blocks) {
  const firstParagraph = blocks[0];
  if (firstParagraph?.type !== 'paragraph' || !firstParagraph.content?.length) return null;
  const [first] = firstParagraph.content;
  const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s+|$)/i.exec(first.text || '');
  if (!match || first.marks?.length) return null;

  first.text = first.text.slice(match[0].length);
  if (!first.text) firstParagraph.content.shift();
  const next = firstParagraph.content[0];
  if (next?.type === 'hardBreak' || next?.text === ' ') firstParagraph.content.shift();
  if (!firstParagraph.content.length) blocks.shift();
  return { type: 'callout', attrs: { kind: calloutKind(match[1]) }, content: blocks.length ? blocks : [paragraph()] };
}

function attachmentReference(tokens = []) {
  const trimmed = tokens.filter(token => token.type !== 'text' || token.content.trim());
  if (trimmed.length === 1 && trimmed[0].type === 'image') {
    return { source: trimmed[0].attrGet('src'), label: plainInline(trimmed[0].children).trim() };
  }
  if (trimmed[0]?.type === 'link_open' && trimmed.at(-1)?.type === 'link_close' &&
      !trimmed.slice(1, -1).some(token => token.type.startsWith('link_'))) {
    return { source: trimmed[0].attrGet('href'), label: plainInline(trimmed.slice(1, -1)).trim() };
  }
  return null;
}

function importParagraph(tokens, resolveLink, skipped, resolveAttachment) {
  if (!resolveAttachment) return [paragraph(importInline(tokens, resolveLink, skipped))];

  const lines = [{ tokens: [], separator: null }];
  for (const token of tokens) {
    if (token.type === 'softbreak' || token.type === 'hardbreak') {
      lines.push({ tokens: [], separator: token });
    } else {
      lines.at(-1).tokens.push(token);
    }
  }

  const blocks = [];
  let pending = [];
  for (const line of lines) {
    const reference = attachmentReference(line.tokens);
    const attachment = reference && resolveAttachment(reference.source, reference.label);
    if (attachment) {
      if (pending.length) blocks.push(paragraph(importInline(pending, resolveLink, skipped)));
      blocks.push(attachment);
      pending = [];
    } else {
      if (pending.length && line.separator) pending.push(line.separator);
      pending.push(...line.tokens);
    }
  }
  if (pending.length || !blocks.length) blocks.push(paragraph(importInline(pending, resolveLink, skipped)));
  return blocks;
}

function importBlocks(tokens, resolveLink, skipped, resolveAttachment) {
  let index = 0;

  function readTable() {
    const rows = [];
    while (index < tokens.length && tokens[index].type !== 'table_close') {
      const token = tokens[index++];
      if (token.type === 'tr_open') rows.push({ type: 'tableRow', content: [] });
      if (token.type === 'th_open' || token.type === 'td_open') {
        const inline = tokens[index++];
        rows.at(-1).content.push({
          type: token.type === 'th_open' ? 'tableHeader' : 'tableCell',
          content: [paragraph(importInline(inline.children, resolveLink, skipped))],
        });
      }
    }
    index++;
    return { type: 'table', content: rows };
  }

  function readList(open) {
    const ordered = open.type === 'ordered_list_open';
    const ordinaryType = ordered ? 'orderedList' : 'bulletList';
    const close = open.type.replace('_open', '_close');
    const start = Number(open.attrGet('start') || 1);
    const lists = [];
    let itemIndex = 0;

    while (index < tokens.length && tokens[index].type !== close) {
      if (tokens[index++].type !== 'list_item_open') continue;
      const item = classifyListItem(read('list_item_close'));
      const type = item.type === 'taskItem' ? 'taskList' : ordinaryType;
      let list = lists.at(-1);
      if (!list || list.type !== type) {
        list = { type, content: [] };
        if (type === 'orderedList') list.attrs = { start: start + itemIndex };
        lists.push(list);
      }
      list.content.push(item);
      itemIndex++;
    }
    index++;
    return lists;
  }

  function read(close) {
    const blocks = [];
    while (index < tokens.length) {
      const token = tokens[index++];
      if (token.type === close) break;
      switch (token.type) {
        case 'paragraph_open':
        case 'heading_open': {
          const inline = tokens[index++];
          index++;
          if (token.type === 'paragraph_open') {
            blocks.push(...importParagraph(inline.children, resolveLink, skipped, resolveAttachment));
          } else {
            blocks.push({ type: 'heading', attrs: { level: Number(token.tag.slice(1)) },
              content: importInline(inline.children, resolveLink, skipped) });
          }
          break;
        }
        case 'blockquote_open': {
          const content = read('blockquote_close');
          blocks.push(importAdmonition(content) || { type: 'blockquote', content });
          break;
        }
        case 'callout_open': {
          const content = read('callout_close');
          blocks.push({ type: 'callout', attrs: token.meta, content: content.length ? content : [paragraph()] });
          break;
        }
        case 'details_open': {
          const summary = tokens[index++];
          const content = read('details_close');
          blocks.push({ type: 'details', attrs: token.meta, content: [
            { type: 'detailsSummary', content: importInline(summary.children, resolveLink, skipped) },
            { type: 'detailsContent', content: content.length ? content : [paragraph()] },
          ] });
          break;
        }
        case 'ordered_list_open':
        case 'bullet_list_open':
          blocks.push(...readList(token));
          break;
        case 'table_open':
          blocks.push(readTable());
          break;
        case 'hr':
          blocks.push({ type: 'horizontalRule' });
          break;
        case 'code_block':
        case 'fence': {
          const language = /^[\w+#.-]+/.exec(token.info.trim())?.[0] || null;
          const code = token.content.replace(/\n$/, '');
          blocks.push({ type: 'codeBlock', attrs: { language }, content: code ? [textNode(code)] : [] });
          break;
        }
        default:
          break;
      }
    }
    return blocks;
  }

  return read();
}

function cleanTitle(title, limit = 240) {
  return title?.replace(/\s+/g, ' ').trim().slice(0, limit) || '';
}

function parseNote(markdown, title, fallbackTitle, resolveLink, resolveAttachment) {
  if (typeof markdown !== 'string') throw new TypeError('Enter Markdown text.');
  if (new Blob([markdown]).size > maxNoteSourceBytes) throw new Error('Each Markdown note can be up to 2 MB.');

  const tokens = markdownParser.parse(markdown.replace(/^\uFEFF/, ''), {});
  const headingTitle = tokens[0]?.type === 'heading_open' && tokens[0].tag === 'h1'
    ? cleanTitle(plainInline(tokens[1]?.children)) : '';
  const explicitTitle = cleanTitle(title);
  const noteTitle = explicitTitle || headingTitle || cleanTitle(fallbackTitle) || 'Untitled';
  const body = headingTitle && headingTitle === noteTitle ? tokens.slice(3) : tokens;
  const warnings = new Set();
  const blocks = importBlocks(body, resolveLink, warnings, resolveAttachment);

  return {
    title: noteTitle,
    content: { type: 'doc', content: blocks.length ? blocks : [paragraph()] },
    warnings: [...warnings],
  };
}

export function markdownToNote(markdown, title) {
  const wrapper = typeof markdown === 'string' && /^\s*(`{3,}|~{3,})(?:md|markdown)[^\S\n]*\n([\s\S]*?)\n\1[^\S\n]*\s*$/i.exec(markdown);
  return parseNote(wrapper ? wrapper[2] : markdown, title);
}

function folderPath(path) {
  return path.slice(0, path.lastIndexOf('/') + 1).replace(/\/$/, '');
}

function fileName(path) {
  return path.split('/').at(-1);
}

function importId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function archivePath(value) {
  const path = value.replace(/\\/g, '/');
  if (path.startsWith('/') || /[\u0000-\u001f]/.test(path) || /^[a-z]:/i.test(path)) return null;
  const parts = path.split('/').filter(part => part && part !== '.');
  if (!parts.length || parts.includes('..') || parts.length > 40) return null;
  return parts.join('/');
}

function ignoredPath(path) {
  return path.split('/').some(part => part === '__MACOSX' || part === '.DS_Store' || part === 'Thumbs.db');
}

function bundleDirectories(entries, archiveName) {
  const paths = new Set(entries.map(({ path }) => path));
  const bundles = new Set();
  for (const { path } of entries) {
    const parts = path.split('/');
    const packageIndex = parts.findIndex(part => part.toLowerCase().endsWith('.textbundle'));
    if (packageIndex >= 0) bundles.add(parts.slice(0, packageIndex + 1).join('/'));
    if (/^text\.(md|markdown|mdown)$/i.test(fileName(path))) {
      const directory = folderPath(path);
      if (paths.has(directory ? `${directory}/info.json` : 'info.json') || (!directory && /\.textpack$/i.test(archiveName))) {
        bundles.add(directory);
      }
    }
  }
  return bundles;
}

function bundleFor(path, bundles) {
  for (let candidate = path; candidate; candidate = folderPath(candidate)) {
    if (bundles.has(candidate)) return candidate;
  }
  return bundles.has('') ? '' : null;
}

function markdownLocation(path, bundle, fallbackName) {
  if (bundle === null) return markdownExtension.test(path) ? path : null;
  if (folderPath(path) !== bundle || !/^text\.(md|markdown|mdown)$/i.test(fileName(path))) return null;
  return `${bundle ? bundle.replace(/\.textbundle$/i, '') : fallbackName}.md`;
}

function localLinkTarget(source, href) {
  if (!href || /^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith('//')) return null;
  const target = href.split(/[?#]/, 1)[0];
  if (!target) return null;
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(target);
  } catch {
    return null;
  }
  const parts = decodedPath.startsWith('/') ? [] : folderPath(source).split('/').filter(Boolean);
  for (const part of decodedPath.split('/')) {
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else if (part && part !== '.') {
      parts.push(part);
    }
  }
  return parts.join('/');
}

function jsonBytes(item) {
  return new Blob([JSON.stringify(item)]).size;
}

function validateNoteSize(note) {
  const bytes = jsonBytes(note);
  if (bytes > maxNotePayloadBytes) throw new Error(`“${note.title}” is too large after Markdown conversion.`);
  return bytes;
}

function base64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  const chunks = [];
  const width = 24_576;
  for (let offset = 0; offset < bytes.length; offset += width) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + width))));
  }
  return chunks.join('');
}

function attachmentMime(bytes) {
  const begins = (...prefix) => prefix.every((byte, index) => bytes[index] === byte);
  const signature = (offset, label) => [...label].every((character, index) => bytes[offset + index] === character.charCodeAt(0));
  if (begins(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (begins(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (signature(0, 'GIF87a') || signature(0, 'GIF89a')) return 'image/gif';
  if (signature(0, 'RIFF') && signature(8, 'WEBP')) return 'image/webp';
  if (signature(0, '%PDF-')) return 'application/pdf';
  return 'application/octet-stream';
}

async function importArchive(archiveEntries, archiveName) {
  const entries = [];
  const locations = new Map();
  const folders = new Map();
  const seenFiles = new Set();
  const assetFiles = new Map();
  const linkedAssets = new Map();
  const warnings = new Set();
  let skippedFiles = 0;
  let totalSourceBytes = 0;
  let totalPayloadBytes = 0;
  let totalAssetBytes = 0;
  const fallbackName = archiveName.replace(/\.(?:zip|textpack|textbundle)$/i, '') || 'Imported note';

  function folderId(path) {
    if (!path) return null;
    if (!folders.has(path)) {
      const parentId = folderId(folderPath(path));
      if (folders.size >= maxImportFolders) throw new Error('The ZIP contains more than 2,000 folders.');
      folders.set(path, { id: importId(), parentId, name: cleanTitle(fileName(path), 120) || 'Imported folder' });
    }
    return folders.get(path).id;
  }

  function findNote(source, href) {
    const path = localLinkTarget(source, href);
    if (!path) return null;
    const id = locations.get(path) || locations.get(`${path}.md`) || locations.get(path.replace(/\.textbundle$/i, '.md'));
    return id ? `#note/${encodeURIComponent(id)}` : null;
  }

  function attach(sourcePath, notePath, href, label) {
    const paths = [localLinkTarget(sourcePath, href), localLinkTarget(notePath, href)];
    const path = paths.find(candidate => assetFiles.has(candidate));
    if (!path) return null;
    const entry = assetFiles.get(path);
    if (!linkedAssets.has(path)) {
      const name = cleanTitle(fileName(path), 160) || 'Attachment';
      linkedAssets.set(path, { entry, name, id: importId(), refs: [] });
    }
    const asset = linkedAssets.get(path);
    const node = { type: 'attachment', attrs: { id: asset.id, name: asset.name, mime: 'application/octet-stream', size: entry.uncompressedSize } };
    asset.refs.push({ node, label, href });
    return node;
  }

  const normalized = [];
  for (const entry of archiveEntries) {
    const path = archivePath(entry.filename);
    if (!path || entry.symlink) {
      skippedFiles++;
      continue;
    }
    if (ignoredPath(path)) continue;
    if (!entry.directory && seenFiles.has(path)) throw new Error(`The archive contains duplicate files named “${path}”.`);
    if (!entry.directory) seenFiles.add(path);
    normalized.push({ entry, path });
  }

  const bundles = bundleDirectories(normalized, archiveName);
  for (const { entry, path } of normalized) {
    const bundle = bundleFor(path, bundles);
    if (entry.directory) {
      if (bundle === null) folderId(path);
      continue;
    }
    const location = markdownLocation(path, bundle, fallbackName);
    if (!location) {
      if (!(bundle !== null && folderPath(path) === bundle && fileName(path).toLowerCase() === 'info.json')) assetFiles.set(path, entry);
      continue;
    }
    if (locations.has(location)) throw new Error(`The ZIP contains multiple Markdown notes for “${location}”.`);
    if (entries.length >= maxImportNotes) throw new Error('The ZIP contains more than 5,000 notes.');
    if (entry.encrypted) throw new Error('Remove the ZIP password before importing.');
    if (entry.uncompressedSize > maxNoteSourceBytes) {
      throw new Error(`“${fileName(path)}” exceeds the 2 MB Markdown limit.`);
    }
    totalSourceBytes += entry.uncompressedSize;
    if (totalSourceBytes > maxArchiveSourceBytes) throw new Error('The ZIP contains more than 20 MB of Markdown.');
    const id = importId();
    entries.push({ entry, id, location, path });
    locations.set(path, id);
    locations.set(location, id);
  }

  if (!entries.length) throw new Error('The ZIP does not contain any Markdown notes.');
  const notes = [];
  for (const { entry, id, location, path } of entries) {
    const markdown = await entry.text(maxNoteSourceBytes);
    const fallbackTitle = fileName(location).replace(markdownExtension, '');
    const parsed = parseNote(markdown, undefined, fallbackTitle,
      href => findNote(path, href) || findNote(location, href),
      (href, label) => attach(path, location, href, label));
    const note = { id, folderId: folderId(folderPath(location)), title: parsed.title, content: parsed.content };
    totalPayloadBytes += validateNoteSize(note);
    if (totalPayloadBytes > maxImportPayloadBytes) throw new Error('The converted notes are too large for one import.');
    parsed.warnings.forEach(warning => warnings.add(warning));
    notes.push(note);
  }

  const workspace = { folders: [...folders.values()], notes };
  totalPayloadBytes += jsonBytes(workspace.folders) + notes.length + 128;
  if (totalPayloadBytes > maxImportPayloadBytes) throw new Error('The converted notes are too large for one import.');
  const attachments = [];
  for (const asset of linkedAssets.values()) {
    const { entry, name, id, refs } = asset;
    try {
      const size = entry.uncompressedSize;
      if (entry.encrypted) throw new Error('the file is encrypted');
      if (!size) throw new Error('the file is empty');
      if (size > maxAttachmentBytes) throw new Error('the file exceeds 10 MB');
      if (totalAssetBytes + size > maxArchiveAssetBytes) throw new Error('the imported attachments exceed 20 MB');
      if (totalPayloadBytes + Math.ceil(size / 3) * 4 + 512 > maxImportPayloadBytes) throw new Error('the import exceeds 60 MB');
      const bytes = await entry.bytes(maxAttachmentBytes);
      const mime = attachmentMime(bytes);
      const attachment = { id, name, mime, size, data: base64(bytes) };
      attachments.push(attachment);
      refs.forEach(({ node }) => { node.attrs.mime = mime; });
      totalAssetBytes += size;
      totalPayloadBytes += jsonBytes(attachment) + 1;
    } catch (error) {
      const reason = error.message.replace(/^([a-z])/, initial => initial.toUpperCase()).replace(/[.!]$/, '');
      warnings.add(`“${name}” was kept as a reference. ${reason}.`);
      for (const { node, label, href } of refs) {
        node.type = 'paragraph';
        node.content = [textNode(`${label || name} (${href})`)];
        delete node.attrs;
      }
    }
  }
  if (attachments.length) workspace.attachments = attachments;
  skippedFiles += assetFiles.size - attachments.length;
  return importResult(workspace, skippedFiles, [...warnings]);
}

function importResult(workspace, skippedFiles = 0, warnings = []) {
  return {
    workspace,
    report: { folders: workspace.folders.length, notes: workspace.notes.length, attachments: workspace.attachments?.length || 0, skippedFiles, warnings },
  };
}

function folderEntries(files) {
  if (files.length > maxArchiveEntries) throw new Error('The folder contains more than 10,000 files.');
  return files.map(file => ({
    filename: file.webkitRelativePath || file.name,
    uncompressedSize: file.size,
    text: limit => {
      if (file.size > limit) throw new Error(`“${file.name}” exceeds the permitted size.`);
      return file.text();
    },
    bytes: async limit => {
      if (file.size > limit) throw new Error(`“${file.name}” exceeds the permitted size.`);
      return new Uint8Array(await file.arrayBuffer());
    },
  }));
}

export async function readImport(file) {
  if (!file?.name && file?.length && file[Symbol.iterator]) {
    const files = [...file];
    return importArchive(folderEntries(files), files[0].webkitRelativePath?.split('/')[0] || 'Imported folder');
  }
  if (!file?.name) throw new Error('Choose a Markdown file, a Markdown ZIP, or a Solace JSON backup.');
  if (file.size > maxImportPayloadBytes) throw new Error('The selected file exceeds the 60 MB import limit.');
  if (/\.(?:zip|textpack|textbundle)$/i.test(file.name)) {
    return importArchive(await readZip(file, maxArchiveEntries), file.name);
  }

  if (/\.json$/i.test(file.name)) {
    let data;
    try {
      data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('This file is not valid JSON.');
    }
    if (!Array.isArray(data?.folders) || !Array.isArray(data?.notes)) {
      throw new Error('The JSON file must contain a Solace workspace backup.');
    }
    const workspace = { folders: data.folders, notes: data.notes };
    for (const key of ['attachments', 'collections', 'dailyNotes']) {
      if (!Object.hasOwn(data, key)) continue;
      if (!Array.isArray(data[key])) throw new Error(`The backup’s ${key} field must be an array.`);
      workspace[key] = data[key];
    }
    return importResult(workspace);
  }

  if (markdownExtension.test(file.name) || /\.txt$/i.test(file.name)) {
    if (file.size > maxNoteSourceBytes) throw new Error('Each Markdown note can be up to 2 MB.');
    const parsed = parseNote(await file.text(), undefined, file.name.replace(/\.[^.]+$/, ''));
    const note = { id: importId(), folderId: null, title: parsed.title, content: parsed.content };
    validateNoteSize(note);
    return importResult({ folders: [], notes: [note] }, 0, parsed.warnings);
  }

  throw new Error('Choose a Markdown note, ZIP/TextPack archive, or JSON backup.');
}

function escapeMarkdown(value) {
  return value.replace(/[\\`*_{}[\]<>&~|]/g, '\\$&').replace(/^[#+\-.=]/gm, '\\$&').replace(/^(\d+)([.)])/gm, '$1\\$2');
}

function markdownDestination(href) {
  return `<${href.replace(/[<>\s]/g, character => encodeURIComponent(character))}>`;
}

const markOrder = ['link', 'bold', 'italic', 'strike', 'code'];

function wrapMark(mark, value, raw) {
  if (mark.type === 'code') {
    const delimiter = '`'.repeat(Math.max(0, ...Array.from(raw.matchAll(/`+/g), item => item[0].length)) + 1);
    const padding = /^`|`$|^ .+ $/.test(raw) ? ' ' : '';
    return `${delimiter}${padding}${raw}${padding}${delimiter}`;
  }
  if (mark.type === 'link') {
    const href = allowedHref(mark.attrs?.href);
    return href ? `[${value}](${markdownDestination(href)})` : value;
  }
  const delimiter = { bold: '**', italic: '*', strike: '~~' }[mark.type];
  return value.replace(/^(\s*)([\s\S]*?\S)(\s*)$/, `$1${delimiter}$2${delimiter}$3`);
}

function inlineMarkdown(nodes = []) {
  const runs = nodes.map(node => ({
    node,
    marks: markOrder.map(type => node.marks?.find(mark => mark.type === type)).filter(Boolean),
  }));

  function render(items, depth) {
    let result = '';
    for (let index = 0; index < items.length;) {
      const { node, marks } = items[index];
      const mark = marks[depth];
      if (!mark) {
        result += node.type === 'hardBreak' ? '  \n' : escapeMarkdown(node.text || '');
        index++;
        continue;
      }
      let end = index + 1;
      const match = JSON.stringify(mark);
      while (end < items.length && JSON.stringify(items[end].marks[depth]) === match) end++;
      const group = items.slice(index, end);
      result += wrapMark(mark, render(group, depth + 1), group.map(item => item.node.text || '').join(''));
      index = end;
    }
    return result;
  }

  return render(runs, 0);
}

function listMarkdown(node) {
  const start = node.attrs?.start || 1;
  return (node.content || []).map((item, index) => {
    const marker = node.type === 'orderedList' ? `${start + index}. ` : '- ';
    const task = item.type === 'taskItem' ? `[${item.attrs?.checked ? 'x' : ' '}] ` : '';
    const dueDate = task && validTaskDate(item.attrs?.dueDate) ? item.attrs.dueDate : null;
    const blocks = item.content || [];
    const body = blocks.map((block, blockIndex) => {
      const text = blockMarkdown(block);
      if (blockIndex === 0 && dueDate) return `${text}${text ? ' ' : ''}📅 ${dueDate}`;
      const prefix = blockIndex === 0 || ['bulletList', 'orderedList', 'taskList'].includes(block.type) ? '' : '\n';
      return `${prefix}${text}`;
    }).join('\n');
    const lines = `${task}${body}`.split('\n');
    return [`${marker}${lines[0]}`, ...lines.slice(1).map(line => line ? `${' '.repeat(marker.length)}${line}` : '')].join('\n');
  }).join('\n');
}

function tableMarkdown(node) {
  const rows = (node.content || []).map(row => (row.content || []).flatMap(cell => {
    const value = (cell.content || []).map(blockMarkdown).join(' ').replace(/\s*\n\s*/g, ' ').trim();
    return [value, ...Array(Math.max(1, cell.attrs?.colspan || 1) - 1).fill('')];
  }));
  if (!rows.length) return '';
  const columns = Math.max(...rows.map(row => row.length));
  const format = row => `| ${Array.from({ length: columns }, (_, index) => row[index] || '').join(' | ')} |`;
  return [format(rows[0]), format(Array(columns).fill('---')), ...rows.slice(1).map(format)].join('\n');
}

function blockMarkdown(node) {
  switch (node.type) {
    case 'doc':
      return (node.content || []).map(blockMarkdown).join('\n\n');
    case 'heading':
      return `${'#'.repeat(Math.min(6, Math.max(1, node.attrs?.level || 1)))} ${inlineMarkdown(node.content)}`;
    case 'paragraph':
      return inlineMarkdown(node.content);
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return listMarkdown(node);
    case 'blockquote':
      return (node.content || []).map(blockMarkdown).join('\n\n').split('\n').map(line => line ? `> ${line}` : '>').join('\n');
    case 'callout': {
      const kind = calloutKind(node.attrs?.kind).toUpperCase();
      const body = (node.content || []).map(blockMarkdown).join('\n\n').trimEnd();
      return [`> [!${kind}]`, ...body.split('\n').map(line => line ? `> ${line}` : '>')].join('\n');
    }
    case 'details': {
      const [summary, body] = node.content || [];
      const label = inlineMarkdown(summary?.content).replace(/\s*\n\s*/g, ' ');
      const blocks = (body?.content || []).map(blockMarkdown).join('\n\n').trimEnd();
      return `<details${node.attrs?.open ? ' open' : ''}>\n<summary>${label}</summary>\n\n${blocks}\n\n</details>`;
    }
    case 'codeBlock': {
      const code = (node.content || []).map(child => child.text || '').join('');
      const fence = '`'.repeat(Math.max(2, ...Array.from(code.matchAll(/`+/g), item => item[0].length)) + 1);
      const language = /^[\w+#.-]+$/.test(node.attrs?.language || '') ? node.attrs.language : '';
      return `${fence}${language}\n${code}\n${fence}`;
    }
    case 'horizontalRule':
      return '---';
    case 'table':
      return tableMarkdown(node);
    case 'linkCard': {
      const href = allowedHref(node.attrs?.href);
      const title = escapeMarkdown(node.attrs?.title || href || 'Link');
      const link = href ? `[${title}](${markdownDestination(href)})` : title;
      const description = node.attrs?.description;
      return description ? `${link}\n\n${escapeMarkdown(description)}` : link;
    }
    case 'attachment': {
      const name = escapeMarkdown(node.attrs?.name || 'Attachment');
      const id = node.attrs?.id;
      const href = typeof id === 'string' && /^[a-z\d_-]+$/i.test(id) ? `/api/media/${id}?download=1` : null;
      return href ? `[${name}](${markdownDestination(href)})` : name;
    }
    default:
      return (node.content || []).map(blockMarkdown).join('\n') || escapeMarkdown(node.text || '');
  }
}

export function noteToMarkdown(note) {
  const title = escapeMarkdown(cleanTitle(note.title) || 'Untitled');
  const body = note.content ? blockMarkdown(note.content).trimEnd() : '';
  return body ? `# ${title}\n\n${body}\n` : `# ${title}\n`;
}

export function downloadNoteMarkdown(note) {
  const basename = cleanTitle(note.title).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').slice(0, 100);
  const href = URL.createObjectURL(new Blob([noteToMarkdown(note)], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = `${basename || 'Untitled'}.md`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1_000);
}
