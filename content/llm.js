/* Optional LLM classification. Sends numbered sentences (text only, no PDF) to the
 * provider configured in Settings → Smart Skim. Returns Map(sentenceIdx -> {facet, importance}). */
var SmartSkimLLM = (function () {
  "use strict";

  const SYSTEM = `You help researchers skim machine-learning papers, like Semantic Scholar's skimming highlights.
For each numbered sentence, decide if it is one of the few sentences a busy reader must see:
- goal: the problem or research question the authors address / what the paper sets out to do
- novelty: what is new versus prior work, key insight, main contribution
- method: the core idea of how their approach works (not routine setup details like hardware or batch size)
- result: a concrete finding or quantitative outcome of THEIR work
- limitation: a weakness, failure case, or open problem the authors acknowledge
- none: everything else (background, prior work, routine details, notation)
Be selective: label at most ~25% of sentences as anything other than none.
importance: 3 = essential, 2 = useful, 1 = minor.
Reply ONLY with JSON: {"labels":[{"i":<number>,"f":"goal|novelty|method|result|limitation","imp":1|2|3}, ...]} listing only non-none sentences.`;

  function buildUser(title, batch) {
    return `Paper: ${title || "(untitled)"}\n\n` + batch.map((c) => `${c.idx} [${c.section}] ${c.text}`).join("\n");
  }

  function parseJSON(txt) {
    txt = String(txt || "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:json)?/gi, "");
    const a = txt.indexOf("{"), b = txt.lastIndexOf("}");
    if (a < 0 || b <= a) throw new Error("model did not return JSON");
    return JSON.parse(txt.slice(a, b + 1));
  }

  const SCHEMA = {
    type: "object",
    properties: {
      labels: {
        type: "array",
        items: {
          type: "object",
          properties: {
            i: { type: "integer" },
            f: { type: "string", enum: ["goal", "novelty", "method", "result", "limitation"] },
            imp: { type: "integer", enum: [1, 2, 3] },
          },
          required: ["i", "f", "imp"],
        },
      },
    },
    required: ["labels"],
  };

  // Ollama's native API: big context window, JSON schema output, thinking off for speed.
  async function callOllama(cfg, user) {
    const base = (cfg.endpoint || "http://localhost:11434").replace(/\/+$/, "").replace(/\/v1$/, "");
    // Privacy guard: paper text may only go to Ollama running on this Mac.
    const host = (base.match(/^https?:\/\/(\[[^\]]+\]|[^/:]+)/i) || [])[1] || "";
    if (!["localhost", "127.0.0.1", "[::1]"].includes(host.toLowerCase())) {
      throw new Error(`Refusing to send text to ${host || base}: Ollama must run on this Mac (localhost)`);
    }
    const url = base + "/api/chat";
    const make = (think) => ({
      model: cfg.model || "qwen3.5:4b",
      stream: false,
      format: SCHEMA,
      keep_alive: "10m",
      ...(think === undefined ? {} : { think }),
      options: { temperature: 0, num_ctx: 16384, num_predict: 1500 }, // cap output: small models can loop
      messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }],
    });
    const post = async (body) => {
      let xhr;
      try {
        xhr = await Zotero.HTTP.request("POST", url, {
          body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
          responseType: "json", timeout: 600000, successCodes: false,
        });
      } catch (e) {
        throw new Error("Can't reach Ollama at " + base + ". Is the Ollama app running?");
      }
      if (xhr.status === 403) throw new Error("Ollama refused the request (403). Run: launchctl setenv OLLAMA_ORIGINS \"*\" and restart Ollama.");
      if (xhr.status === 404) throw new Error(`Model "${body.model}" not found in Ollama. Run: ollama pull ${body.model}`);
      if (xhr.status !== 200) throw new Error(`Ollama error ${xhr.status}: ${JSON.stringify(xhr.response).slice(0, 200)}`);
      return xhr.response?.message?.content || "";
    };
    let txt = await post(make(false));
    try { parseJSON(txt); return txt; }
    catch (_) {
      // Some thinking models ignore the JSON schema when thinking is off; retry with the model's default.
      Zotero.debug("[Smart Skim] Ollama reply was not JSON, retrying with default thinking");
      return post(make(undefined));
    }
  }

  async function callOpenAI(cfg, user) {
    const url = (cfg.endpoint || "https://api.openai.com/v1").replace(/\/+$/, "") + "/chat/completions";
    const body = {
      model: cfg.model || "gpt-4o-mini",
      temperature: 0,
      messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }],
    };
    const headers = { "Content-Type": "application/json" };
    if (cfg.apiKey) headers.Authorization = "Bearer " + cfg.apiKey;
    const xhr = await Zotero.HTTP.request("POST", url, { body: JSON.stringify(body), headers, responseType: "json", timeout: 120000 });
    return xhr.response.choices[0].message.content;
  }

  async function callAnthropic(cfg, user) {
    const url = (cfg.endpoint || "https://api.anthropic.com").replace(/\/+$/, "") + "/v1/messages";
    const body = {
      model: cfg.model || "claude-haiku-4-5",
      max_tokens: 4096,
      system: SYSTEM,
      messages: [{ role: "user", content: user }],
    };
    const headers = { "Content-Type": "application/json", "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" };
    const xhr = await Zotero.HTTP.request("POST", url, { body: JSON.stringify(body), headers, responseType: "json", timeout: 120000 });
    return xhr.response.content.map((b) => b.text || "").join("");
  }

  async function classify(cfg, title, candidates, onProgress) {
    const call = cfg.provider === "anthropic" ? callAnthropic : cfg.provider === "ollama" ? callOllama : callOpenAI;
    const labels = new Map();
    const BATCH = cfg.provider === "ollama" ? 40 : 120; // smaller batches keep local models accurate and fast
    for (let k = 0; k < candidates.length; k += BATCH) {
      const batch = candidates.slice(k, k + BATCH);
      onProgress && onProgress(k / candidates.length);
      const out = parseJSON(await call(cfg, buildUser(title, batch)));
      for (const l of out.labels || []) {
        if (typeof l.i !== "number" || !l.f) continue;
        labels.set(l.i, { facet: String(l.f).toLowerCase(), importance: Math.min(3, Math.max(1, +l.imp || 1)) });
      }
    }
    return labels;
  }

  return { classify, parseJSON, _callOllama: callOllama };
})();
