import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { server } from "../server.mjs";

let url;
before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = `http://127.0.0.1:${server.address().port}/api/triage`;
});
after(() => new Promise((resolve) => server.close(resolve)));

async function post(body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return { status: response.status, data: await response.json() };
}

for (const [label, body] of [
  ["пустое тело", ""], ["битый JSON", "{"], ["null", "null"], ["массив", "[]"],
  ["нет поля text", "{}"], ["число", '{"text":42}'], ["пустая строка", '{"text":""}'],
  ["пробельные символы", JSON.stringify({ text: " \t\n " })],
]) {
  test(`400 при неверном вводе: ${label}`, async () => {
    assert.deepEqual(await post(body), { status: 400, data: { status: "invalid_input" } });
  });
}

for (const [text, topic] of [
  ["  Когда доставка?  ", "delivery"], ["Сколько стоит? Какая цена?", "pricing"], ["Здравствуйте", "other"],
]) {
  test(`200 с черновиком: ${topic}`, async () => {
    const result = await post(JSON.stringify({ text }));
    assert.equal(result.status, 200);
    assert.deepEqual(Object.keys(result.data).sort(), ["draft", "status", "topic"]);
    assert.equal(result.data.status, "ready");
    assert.equal(result.data.topic, topic);
    assert.equal(typeof result.data.draft, "string");
    assert.ok(result.data.draft.trim());
  });
}

const manual = { status: 200, data: { status: "manual_review", topic: null, draft: null } };
for (const marker of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`ручной разбор при ${marker}`, async () => {
    assert.deepEqual(await post(JSON.stringify({ text: marker })), manual);
  });
}

test("таймаут прерывает ожидание ответа имитатора", async () => {
  const start = performance.now();
  const result = await post(JSON.stringify({ text: "[timeout]" }));
  const elapsed = performance.now() - start;
  assert.deepEqual(result, manual);
  // Имитатор отвечает через 1200 мс, оставляем запас на HTTP и планировщик.
  assert.ok(elapsed < 900, `Ответ занял ${elapsed} мс`);
});
