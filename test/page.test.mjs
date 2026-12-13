import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

// Запускаем обработчик из самой страницы. Сеть и элементы формы заменены
// простыми объектами, чтобы управлять порядком ответов без задержек.
function page(fetch) {
  const elements = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)]
    .map(([, id]) => [`#${id}`, { textContent: "" }]));
  let submit;
  elements.form = {
    addEventListener(type, handler) {
      assert.equal(type, "submit");
      submit = handler;
    },
  };
  elements["#message"].focus = () => {};
  runInNewContext(script, { document: { querySelector: key => elements[key] }, fetch });
  return {
    elements,
    send(text) {
      elements["#message"].value = text;
      return submit({ preventDefault() {} });
    },
  };
}

function reply(data) {
  return { ok: true, status: 200, json: async () => data };
}
const ready = reply({ status: "ready", topic: "pricing", draft: "Уточним стоимость." });

test("после успеха ручной разбор убирает тему и черновик, сохраняя исходную заявку", async () => {
  const replies = [ready, reply({ status: "manual_review", topic: null, draft: null })];
  const { elements, send } = page(async () => replies.shift());
  await send("Сколько стоит доставка?");
  assert.equal(elements["#topic"].textContent, "Стоимость");
  assert.equal(elements["#draft"].textContent, "Уточним стоимость.");
  assert.equal(elements["#answer"].hidden, false);

  const pending = send("Вторая заявка [error]");
  assert.equal(elements["#draft"].textContent, "");
  await pending;
  assert.match(elements["#status"].textContent, /ручной разбор/i);
  assert.equal(elements["#topic"].textContent, "");
  assert.equal(elements["#draft"].textContent, "");
  assert.equal(elements["#answer"].hidden, true);
  assert.equal(elements["#message"].value, "Вторая заявка [error]");
});

for (const lateError of [false, true]) {
  test(`старый ${lateError ? "сбой" : "ответ"} не затирает результат последнего запроса`, async () => {
    let finish;
    const first = new Promise((resolve, reject) => {
      finish = () => {
        if (lateError) reject(new Error("network"));
        else resolve(reply({ status: "ready", topic: "other", draft: "Старый черновик" }));
      };
    });
    const replies = [first, ready];
    const { elements, send } = page(() => replies.shift());
    const pending = send("Первый запрос");
    await send("Второй запрос");
    finish();
    await pending;
    assert.equal(elements["#draft"].textContent, "Уточним стоимость.");
    assert.equal(elements["#answer"].hidden, false);
    assert.match(elements["#status"].textContent, /проверьте черновик/i);
  });
}

test("пустая повторная отправка пропускает API и отменяет показ запоздавшего черновика", async () => {
  let finish;
  let calls = 0;
  const { elements, send } = page(() => {
    calls++;
    return new Promise(resolve => { finish = resolve; });
  });
  const pending = send("Первая заявка");
  await send("  ");
  finish(ready);
  await pending;
  assert.equal(calls, 1);
  assert.match(elements["#status"].textContent, /введите текст/i);
  assert.equal(elements["#draft"].textContent, "");
  assert.equal(elements["#answer"].hidden, true);
});
