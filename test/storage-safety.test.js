const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const storage = read("modules/storage.js");

function makeArea(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index],
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
}

function makeManager(local, session, fields = {}) {
  const win = {};
  const document = { getElementById: id => ({ value: fields[id] }) };
  const notices = [];
  const run = new Function("window", "document", "localStorage", "sessionStorage", "alert", "confirm", storage);
  run(win, document, local, session, text => notices.push(text), () => true);
  const manager = Object.create(win.StorageManager.prototype);
  manager.t = key => key;
  manager.displayNotification = text => notices.push(text);
  manager.closeEditModal = () => { manager.closed = true; };
  manager.refreshDisplay = () => {};
  return { manager, notices };
}

test("名前の変更に失敗しても元のキーと変更先のデータを失わず、再試行できる", () => {
  const local = makeArea({ old: "first", next: "previous" });
  const { manager, notices } = makeManager(local, null, { editKey: "next", editValue: "edited" });
  const save = local.setItem;
  local.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  manager.saveEdit("old", "local");
  assert.equal(local.getItem("old"), "first");
  assert.equal(local.getItem("next"), "previous");
  assert.ok(!manager.closed);
  assert.deepEqual(notices, ["alert.saveFailed"]);
  local.setItem = save;
  manager.saveEdit("old", "local");
  assert.equal(local.getItem("old"), null);
  assert.equal(local.getItem("next"), "edited");
  assert.ok(manager.closed);
});

test("編集だけで空白を含むキー名を変更しない", () => {
  const session = makeArea({ " key ": "original", key: "other" });
  const { manager } = makeManager(null, session, { editKey: " key ", editValue: "edited" });
  manager.saveEdit(" key ", "session");
  assert.equal(session.getItem(" key "), "edited");
  assert.equal(session.getItem("key"), "other");
});

test("一方のStorageが使えないときも他方は読め、書き込み確認で既存の値を消さない", () => {
  const blocked = { get length() { throw new DOMException("blocked", "SecurityError"); } };
  const session = makeArea({ __playground_probe__: "keep", __playground_probe__1: "", quota_test: "keep" });
  const { manager } = makeManager(blocked, session);
  const state = manager.probeStorage();
  assert.deepEqual(state.local, { readable: false, writable: false });
  assert.deepEqual(state.session, { readable: true, writable: true });
  assert.ok(manager.storageUsable);
  assert.equal(manager.getStorageState("local"), "");
  assert.equal(session.length, 3);
  assert.equal(session.getItem("__playground_probe__"), "keep");
  assert.equal(session.getItem("__playground_probe__1"), "");
  assert.notEqual(manager.unusedKey(session, "quota_test"), "quota_test");
  assert.equal(makeManager(blocked, blocked).manager.storageUsable, false);
});

// コードだけを検査する（説明のコメントに語が出てくるため）
const NL = String.fromCharCode(10);
const stripComments = (source) =>
  source
    .split(NL)
    .filter((line) => !line.trim().startsWith("//"))
    .join(NL);

const slice = (source, startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0, `見つからない: ${startMarker}`);
  assert.ok(end > start, `見つからない: ${endMarker}`);
  return stripComments(source.slice(start, end));
};

test("折りたたみ生成は入力欄をouterHTMLで複製せずノードのまま移動する", () => {
  const section = slice(storage, "createCollapsibleStorageOperations() {", "toggleCollapsibleSection(header) {");
  assert.doesNotMatch(section, /outerHTML/);
  assert.doesNotMatch(section, /inputArea\.remove\(\)/);
  assert.match(section, /content\.append\(inputArea, actionsDiv\)/);
});

test("ストレージ監視はインスタンスへ代入せずプロトタイプを包む", () => {
  const section = slice(storage, "wrapStorageAPIs() {", "showUpdateNotification(event) {");
  assert.doesNotMatch(section, /localStorage\.(setItem|removeItem|clear)\s*=/);
  assert.doesNotMatch(section, /sessionStorage\.(setItem|removeItem|clear)\s*=/);
  assert.doesNotMatch(section, /Object\.defineProperty\(\s*(localStorage|sessionStorage)/);
  assert.match(section, /Storage\.prototype\[method\] = function/);
});

test("編集モーダルはキーと値をHTML文字列へ差し込まない", () => {
  const section = slice(storage, "showEditModal(originalKey, originalValue, storageType) {", "closeEditModal() {");
  assert.doesNotMatch(section, /innerHTML/);
  assert.doesNotMatch(section, /onclick=/);
  assert.match(section, /keyField\.value = originalKey/);
  assert.match(section, /valueField\.value = originalValue/);
});

test("createElementヘルパーは属性値を文字列連結で組み立てない", () => {
  const section = slice(storage, "createElement(tag, props", "showEditModal(originalKey");
  assert.match(section, /node\.textContent = value/);
  assert.match(section, /node\.setAttribute\(name, value\)/);
  assert.doesNotMatch(section, /innerHTML/);
});

test("Storageが使えない環境でも画面を止めない", () => {
  const main = read("main.js");
  // 1つのモジュールの失敗で残りの初期化を巻き添えにしない
  const init = slice(main, "init() {", "setupLanguageSwitch() {");
  assert.match(init, /for \(const \[name, step\] of steps\)/);
  assert.match(init, /try \{[\s\S]*?step\(\);[\s\S]*?\} catch/);
  // あいさつのためのStorage読み書きで落ちない
  const welcome = slice(main, "showInitialMessage() {", "const app =");
  assert.match(welcome, /try \{[\s\S]*?localStorage[\s\S]*?\} catch/);

  // 読み書きできるかを実際に試してから組み立てる
  assert.match(storage, /probeStorage\(\) \{/);
  assert.match(storage, /get storageUsable\(\)/);
  assert.match(storage, /showStorageUnavailableNotice\(\) \{/);
  const storageInit = slice(storage, "init() {", "editItem(key, storageType) {");
  assert.match(storageInit, /if \(!this\.storageUsable\)/);
  assert.match(storageInit, /this\.showStorageUnavailableNotice\(\);/);

  // 例外は画面の言葉にする
  assert.match(storage, /reportStorageError\(error\) \{/);
  assert.match(storage, /storageError\.quota/);
  assert.match(storage, /storageError\.blocked/);
  for (const method of ["refreshDisplay() {", "saveData() {", "clearStorage(type) {"]) {
    const section = storage.slice(storage.indexOf(method), storage.indexOf(method) + 900);
    assert.match(section, /this\.safely\(/, `${method} が safely で包まれていない`);
  }
});

test("XSSデモはStorageが読めなくても動く", () => {
  const xss = read("modules/xss.js");
  const snapshot = slice(xss, "captureStorageSnapshot() {", "analyzeSecurityImpact(");
  assert.match(snapshot, /try \{/);
  assert.match(snapshot, /catch \(e\) \{/);
  const demo = slice(xss, "ensureDemoData(script) {", "prepareDemoData(script) {");
  assert.match(demo, /try \{[\s\S]*?catch/);
});
