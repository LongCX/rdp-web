import { test } from 'node:test';
import assert from 'node:assert/strict';
import { id, ids, labels, pick, withChosen, type Found } from '../src/page/machines.ts';

const at = (host: string, ms?: number | null, name = host): Found => ({ name, host, port: 3389, ms });
const [pc, box, nas] = [at('192.168.1.5', 2, 'PC'), at('192.168.1.6', null, 'Box'), at('100.64.0.3', 40, 'NAS')];

test('the computer used last is chosen, and waited for while the search goes on', () => {
  assert.equal(pick([pc, box], id(box), true), box, 'also when it is off');
  assert.equal(pick([pc], id(nas), true), undefined);
  assert.equal(pick([pc], id(nas), false), pc);
});

test('else it is the first that answers', () => {
  assert.equal(pick([box, nas, pc], undefined, true), nas);
  assert.equal(pick([box], undefined, true), undefined, 'one that is on may come');
  assert.equal(pick([box], undefined, false), box);
  assert.equal(pick([], undefined, false), undefined);
});

test('the chosen computer stays in the list', () => {
  assert.deepEqual(withChosen([pc, box], pc, false), [pc, box]);
  assert.deepEqual(withChosen([pc], undefined, false), [pc]);
  // the gateway has been started again and does not know it yet, or it was off too long
  assert.deepEqual(withChosen([box], pc, true), [box, { ...pc, ms: undefined }]);
  assert.deepEqual(withChosen([box], pc, false), [box, { ...pc, ms: null }]);
});

test('a computer that is reached in another way by now is still the same', () => {
  const far = at('100.64.0.5', 3, 'PC'),
    near = { ...pc, also: ['100.64.0.5'] };
  assert.deepEqual(ids(near), ['192.168.1.5:3389', '100.64.0.5:3389']);
  assert.equal(pick([box, near], id(far), true), near);
  assert.deepEqual(withChosen([box, near], far, false), [box, near]);
});

test('computers of the same name are told apart', () => {
  assert.deepEqual(labels([pc, box]), ['PC', 'Box']);
  assert.deepEqual(labels([at('10.0.0.1', 1, 'ubuntu'), at('10.0.0.2', 1, 'ubuntu'), pc]), [
    'ubuntu (10.0.0.1)',
    'ubuntu (10.0.0.2)',
    'PC',
  ]);
});
