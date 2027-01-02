import { test } from 'node:test';
import assert from 'node:assert/strict';
import { id, ids, labels, pick, seen, withChosen, type Found } from '../src/page/machines.ts';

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
    near = { ...pc, also: ['100.64.0.5:3389'] };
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
  // a second server on the same one
  const other = (m: Found) => ({ ...m, port: 3390 });
  assert.deepEqual(labels([pc, other(pc)]), ['PC (192.168.1.5)', 'PC (192.168.1.5:3390)']);
  const nameless = at('10.0.0.1', 1);
  assert.deepEqual(labels([nameless, other(nameless)]), ['10.0.0.1', '10.0.0.1:3390']);
  assert.deepEqual(labels([other(nameless)]), ['10.0.0.1']);
});

test('of each computer on the tailnet it is told why it is missing', () => {
  const far = (name: string, host: string, online = true) => ({ name, host, online });
  const tailnet = [
    far('asleep', '100.64.0.4', false),
    far('macbook', '100.64.0.2'),
    far('nas', '100.64.0.3'),
    far('pc', '100.64.0.5'),
  ];
  // the PC is listed at its address at home, and the NAS has answered before
  const machines = [{ ...pc, also: ['100.64.0.5:3389'] }, at('100.64.0.3', null, 'nas')];
  assert.deepEqual(seen(tailnet, machines), [
    { name: 'asleep', state: 'off' },
    { name: 'macbook', state: 'silent' },
    { name: 'nas', state: 'listed' },
    { name: 'pc', state: 'listed' },
  ]);
  // 100.64.0.5 is not 100.64.0.50
  assert.equal(seen([far('x', '100.64.0.5')], [at('100.64.0.50', 1)])[0].state, 'silent');
});
