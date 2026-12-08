import assert from 'node:assert/strict';
import test from 'node:test';
import { boardColumns, collectionCsv, purchaseCollection, studyCollection, viewRows } from '../src/collection-model.js';

test('saved layouts use the same records for grouping, filters, search and numeric ordering', () => {
  const collection = purchaseCollection();
  collection.rows = [
    { id: 'one', title: 'Briefcase', values: { price: 90, status: 'Shortlist', context: 'A commuting option' } },
    { id: 'two', title: 'Day bag', values: { price: 120, status: 'Considering' } },
    { id: 'three', title: 'Messenger bag', values: { price: 20, status: 'Shortlist' } },
    { id: 'four', title: 'Other bag', values: {} },
  ];
  const board = collection.views[2];
  const filtered = {
    ...board,
    filter: { fieldId: 'price', operator: 'greater', value: '25' },
    sort: { fieldId: 'price', direction: 'desc' },
  };
  const rows = viewRows(collection, filtered);
  assert.deepEqual(rows.map(row => row.id), ['two', 'one']);
  assert.deepEqual(viewRows(collection, board, 'commuting').map(row => row.id), ['one']);
  assert.deepEqual(boardColumns(collection, filtered, rows).find(column => column.value === 'Shortlist').rows.map(row => row.id), ['one']);
  assert.deepEqual(boardColumns(collection, board, collection.rows).at(-1).rows.map(row => row.id), ['four']);
  assert.equal(studyCollection().views[1].groupFieldId, 'status');
});

test('collection CSV quotes data and neutralizes spreadsheet formulas in text cells', () => {
  const collection = purchaseCollection();
  collection.rows = [{
    id: 'entry', title: '=2+2', noteId: 'note', values: { price: -5, context: 'He said "yes", then left' },
  }];
  const csv = collectionCsv(collection, [{ id: 'note', title: 'Week 1' }]);
  assert.match(csv, /^"Name","Status","Price","Product link","Why I saved it","Linked note"/);
  assert.match(csv, /"'=2\+2","","-5","","He said ""yes"", then left","Week 1"/);
});
