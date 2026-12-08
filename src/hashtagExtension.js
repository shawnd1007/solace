import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { findTagRanges, skipTagMarks } from './workflows.js';

const key = new PluginKey('solaceHashtags');

function renderTags(doc) {
  const decorations = [];
  doc.descendants((node, position) => {
    if (node.type.spec.code) return false;
    if (!node.isTextblock) return true;
    let text = '';
    node.forEach((child) => {
      text += child.isText && !skipTagMarks(child.marks) ? child.text : ' '.repeat(child.nodeSize);
    });
    for (const { tag, from, to } of findTagRanges(text)) {
      const start = position + 1;
      decorations.push(Decoration.inline(start + from, start + to, {
        class: 'sol-editor__tag',
        'data-solace-tag': tag,
        title: 'Ctrl or Command-click to open #' + tag,
      }));
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

export const HashtagDecorations = Extension.create({
  name: 'solaceHashtags',
  addProseMirrorPlugins() {
    return [new Plugin({
      key,
      state: {
        init: (_, state) => renderTags(state.doc),
        apply: (transaction, previous) => transaction.docChanged ? renderTags(transaction.doc) : previous,
      },
      props: {
        decorations: (state) => key.getState(state),
      },
    })];
  },
});
