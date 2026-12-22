import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell as usersCell } from '../src/lib/admin-users/input';
import { csvCell as reportCell } from '../src/lib/product/report';

// Every export must neutralise the same cells: a spreadsheet does not care which screen produced the file.
test('both CSV cell writers neutralise the same formula starts, including a leading tab or carriage return', () => {
  const dangerous = ['=1+1', '+1', '-1', '@x', '  =1', '\t=1', '\tplain', '\rplain'];
  for (const value of dangerous) {
    for (const [name, cell] of [['users', usersCell], ['report', reportCell]] as const) {
      assert.match(cell(value), /^"?'/, `${name}: ${JSON.stringify(value)}`);
    }
  }
  for (const value of ['plain', 'اسم المتدرب', 'a-b', ' leading space']) {
    assert.doesNotMatch(usersCell(value), /^"?'/);
    assert.doesNotMatch(reportCell(value), /^"?'/);
  }
});
