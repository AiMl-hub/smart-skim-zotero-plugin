import fs from "fs"; import vm from "vm";
const root = new URL("..", import.meta.url).pathname;
let mode = "ok", calls = [];
const Zotero = { debug: () => {}, HTTP: { request: async (m, url, o) => {
  const body = JSON.parse(o.body); calls.push({ url, think: body.think, num_ctx: body.options.num_ctx, model: body.model, hasSchema: typeof body.format === "object" });
  if (mode === "down") throw new Error("NS_ERROR_CONNECTION_REFUSED");
  if (mode === "404") return { status: 404, response: { error: "model not found" } };
  if (mode === "junk" && body.think === false) return { status: 200, response: { message: { content: "Sure! Here are labels..." } } };
  const ids = [...body.messages[1].content.matchAll(/^(\d+) \[/gm)].map((x) => +x[1]);
  return { status: 200, response: { message: { content: "<think>hmm {x}</think>" + JSON.stringify({ labels: ids.filter((_, k) => k % 5 === 0).map((i, k) => ({ i, f: ["goal","novelty","method","result","limitation"][k % 5], imp: 2 })) }) } } };
} } };
const ctx = vm.createContext({ Zotero, console, JSON, Math, Map, String, Object, Array, Number, Error, Promise });
vm.runInContext(fs.readFileSync(root + "content/llm.js", "utf8"), ctx);
const L = vm.runInContext("SmartSkimLLM", ctx);
const cands = Array.from({ length: 95 }, (_, k) => ({ idx: k * 2, section: "method", text: "We train the model on data number " + k + "." }));
const cfg = { provider: "ollama", model: "qwen3.5:4b", endpoint: "http://localhost:11434/v1/" };
let r = await L.classify(cfg, "T", cands); console.log("ok: labels", r.size, "calls", calls.length, JSON.stringify(calls[0]));
calls = []; mode = "junk"; r = await L.classify(cfg, "T", cands.slice(0, 10)); console.log("junk->retry: labels", r.size, "thinks", calls.map((c) => c.think));
for (const m of ["404", "down"]) { mode = m; try { await L.classify(cfg, "T", cands.slice(0, 3)); } catch (e) { console.log(m + ":", e.message); } }
mode = "ok"; try { await L.classify({ provider: "ollama", endpoint: "http://192.168.1.20:11434" }, "T", cands.slice(0, 3)); } catch (e) { console.log("remote:", e.message); }
calls = []; await L.classify({ provider: "ollama" }, "T", cands.slice(0, 3)); console.log("default:", JSON.stringify(calls[0]));
