const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function element() {
  const classes = new Set(['hidden']);
  return {
    children: [],
    set innerHTML(value) { this.html = value; this.children = []; },
    get innerHTML() { return this.html || this.textContent || ''; },
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name),
      toggle: (name, force) => force ? classes.add(name) : classes.delete(name)
    },
    addEventListener(type, callback) { this[type] = callback; },
    appendChild(child) { this.children.push(child); }
  };
}

test('employees can load older worked shifts with complete daily totals', async () => {
  const staff = { id: 'employee' };
  const rows = Array.from({ length: 34 }, (_, i) => ({
    id: String(i),
    clock_in: i < 31 ? '2022-01-12T09:00:00+08:00' : '2021-12-25T09:00:00+08:00',
    clock_out: i < 31 ? '2022-01-12T10:00:00+08:00' : '2021-12-25T10:00:00+08:00'
  }));
  const ranges = [];
  const events = {};
  const elements = Object.fromEntries(
    ['shifts-list', 'shifts-loading', 'shifts-empty', 'shifts-load-older', 'shifts-toggle-scheduled']
      .map(id => [id, element()])
  );
  const query = {
    select() { return this; },
    eq(field, id) { assert.deepEqual([field, id], ['staff_id', staff.id]); return this; },
    order() { return this; },
    async range(first, last) {
      ranges.push([first, last]);
      return { data: rows.slice(first, last + 1) };
    }
  };
  let session = null;
  const window = {
    ClockAuth: { getSession: () => session },
    supabase: { createClient: () => ({ from: table => { assert.equal(table, 'shifts'); return query; } }) },
    addEventListener: (type, callback) => { events[type] = callback; }
  };
  const context = vm.createContext({ window, console, document: {
    getElementById: id => elements[id],
    querySelectorAll: () => [],
    createElement: element
  } });
  for (const file of ['db.js', 'app.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
  }
  window.ClockDB.init();
  window.ClockDB.getMyRoster = async () => [];
  await window.ClockApp.init();
  session = staff;
  await window.ClockApp.loadMyShifts();
  const list = elements['shifts-list'];
  const older = elements['shifts-load-older'];
  assert.equal(older.classList.contains('hidden'), false);
  assert.match(list.children[0].children[0].innerHTML, /30\.00 hrs/);

  await older.click();
  assert.deepEqual(ranges, [[0, 30], [30, 60]]);
  assert.equal(list.children.length, 2);
  assert.match(list.children[0].children[0].innerHTML, /31\.00 hrs/);
  assert.match(list.children[1].children[0].innerHTML, /2021/);
  assert.equal(older.classList.contains('hidden'), true);
  session = null;
  events['session:logout']();
  assert.equal(list.children.length, 0);
});

test('the shift history banner remembers each employee separately across reloads', async () => {
  const stored = new Map();
  async function boot(id) {
    const banner = element();
    const dismiss = element();
    const window = {
      ClockAuth: { getSession: () => ({ id }) },
      ClockDB: { getActiveShift: async () => null, getMyRoster: async () => [], getServerTime: async () => new Date() },
      addEventListener() {}
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), {
      window, console,
      localStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) },
      document: {
        getElementById: id => ({ 'shift-history-banner': banner, 'shift-history-banner-dismiss': dismiss }[id]),
        querySelectorAll: () => []
      }
    });
    await window.ClockApp.init();
    return { hidden: () => banner.classList.contains('hidden'), dismiss: dismiss.click };
  }

  const first = await boot('employee-1');
  assert.equal(first.hidden(), false);
  first.dismiss();
  assert.equal(first.hidden(), true);
  assert.equal((await boot('employee-1')).hidden(), true);
  assert.equal((await boot('employee-2')).hidden(), false);
});
