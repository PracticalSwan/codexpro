import assert from "node:assert/strict";
import { toolCardWidgetHtml } from "../dist/toolCardWidget.js";

const scripts = [...toolCardWidgetHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
const widgetScript = scripts.at(-1)?.[1];
if (!widgetScript) throw new Error("tool-card widget script missing");

class FakeElement {
  constructor() {
    this.innerHTML = "";
    this.textContent = "";
    this.listeners = new Map();
  }

  addEventListener(name, listener) {
    this.listeners.set(name, listener);
  }

  closest(selector) {
    return selector === "[data-copy-card-output]" ? this : null;
  }
}

function mount(openai = {}) {
  const root = new FakeElement();
  const timers = [];
  const listeners = new Map();
  const document = {
    documentElement: { dataset: {} },
    getElementById(id) {
      return id === "root" ? root : null;
    }
  };
  const sent = [];
  const host = { postMessage(message) { sent.push(message); } };
  const window = {
    parent: host,
    openai,
    setTimeout(callback, delay) {
      timers.push({ callback, delay });
      return timers.length;
    },
    clearTimeout() {},
    addEventListener(name, listener) {
      listeners.set(name, listener);
    }
  };
  let copied = "";
  const navigator = {
    clipboard: {
      async writeText(value) {
        copied = value;
      }
    }
  };
  new Function("window", "document", "navigator", "Element", widgetScript)(window, document, navigator, FakeElement);
  return {
    root,
    timers,
    listeners,
    document,
    copied: () => copied,
    sent, host
  };
}

const bashPayload = {
  codexpro_tool: "bash",
  command: "npm run check",
  cwd: "/tmp/workspace",
  exitCode: 0,
  durationMs: 437,
  stdout: "✓ checks passed",
  stderr: ""
};

const nested = mount({
  theme: "light",
  toolOutput: { result: { payload: { structuredContent: bashPayload } } }
});
assert.match(nested.root.innerHTML, /Verification completed/);
assert.match(nested.root.innerHTML, /npm run check/);
assert.match(nested.root.innerHTML, /Passed/);
assert.equal(nested.document.documentElement.dataset.theme, "light");

const copyButton = new FakeElement();
await nested.root.listeners.get("click")({ target: copyButton });
assert.match(nested.copied(), /\$ npm run check/);
assert.equal(copyButton.textContent, "Copied");

const delayed = mount();
assert.match(delayed.root.innerHTML, /Preparing result/);
delayed.listeners.get("openai:set_globals")({
  detail: {
    globals: {
      theme: "dark",
      mcp_tool_result: {
        structuredContent: {
          codexpro_tool: "open_workspace",
          root: "/tmp/workspace",
          agents_loaded: true,
          tool_mode: "standard",
          write_mode: "handoff",
          bash_mode: "safe",
          git_status: "working tree clean"
        }
      }
    }
  }
});
assert.match(delayed.root.innerHTML, /Connected workspace/);
assert.equal(delayed.document.documentElement.dataset.theme, "dark");

const unavailable = mount();
assert.equal(unavailable.timers.length, 1);
unavailable.timers[0].callback();
assert.match(unavailable.root.innerHTML, /Result unavailable/);

const standard = mount();
assert.equal(standard.sent[0].method, "ui/initialize");
const message = standard.listeners.get("message");
message({ source: {}, data: { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2026-01-26" } } });
assert.equal(standard.sent.length, 1);
message({ source: standard.host, data: { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2026-01-26", hostContext: { theme: "dark" } } } });
assert.equal(standard.sent[1].method, "ui/notifications/initialized");
message({ source: standard.host, data: { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: bashPayload } } });
assert.match(standard.root.innerHTML, /Verification completed/);
assert.equal(standard.document.documentElement.dataset.theme, "dark");
message({ source: standard.host, data: { jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params: { theme: "light" } } });
assert.equal(standard.document.documentElement.dataset.theme, "light");

const cardCases = [
  [{codexpro_tool:"codexpro_self_test",health:"pass",passed:15,failed:0,checks:[{name:"auth",status:"pass",detail:"configured"}]}, /CodexPro health check/, /15/],
  [{codexpro_tool:"connection_diagnostics",state:"degraded",auth_failures:2}, /Connection health/, /auth failures/],
  [{codexpro_tool:"tool_surface_diagnostics",matches_expected:false,missing_tools:["read"]}, /Tool availability/, /Missing tools/],
  [{codexpro_tool:"run_checks",executed:false,checks:[{id:"check_1",command:"npm test"}]}, /Not run/, /npm test/],
  [{codexpro_tool:"verify_changes",complete:true,ok:true,results:[]}, /No checks run/, /Verification checks/],
  [{codexpro_tool:"verify_changes",complete:true,ok:true,source_evidence:{current_matches:false},results:[{ok:true,check:{command:"npm test"}}]}, /Stale/, /Source changed/],
  [{codexpro_tool:"verify_changes",complete:true,ok:false,results:[{ok:false,check:{command:"npm test"},structured:{failures:[{message:"<script>bad</script>"}]}}]}, /Failure evidence/, /&lt;script&gt;bad/],
  [{codexpro_tool:"start_checks",job:{id:"job_1",state:"queued"}}, /Verification job/, /completion has not been verified/],
  [{codexpro_tool:"start_verification",job:{state:"running",progress:{completed:1,total:3}}}, /1 \/ 3/, /running/],
  [{codexpro_tool:"job_status",job:{state:"completed",result:{ok:false}}}, /Checks failed/, /Verification job/],
  [{codexpro_tool:"operation_status",found:true,operation:{id:"op_1",state:"started"}}, /not settled/, /Operation receipt/],
  [{codexpro_tool:"preflight_changes",ok:false,paths:["a"],issues:[{path:"a",kind:"secret",detail:"value withheld"}]}, /Issues found/, /value withheld/],
  [{codexpro_tool:"challenge_tests",mode:"experiment",baseline:{status:"inconclusive"},mutations:[{path:"a",status:"not_run"}]}, /Baseline not established/, /not_run/],
  [{codexpro_tool:"simulate_contract",seed:1,scenarios:[{name:"rate limited",status:429,expected:"retry"}]}, /Offline contract lab/, /HTTP 429/]
];
for (const [payload,first,second] of cardCases) {
  const mounted=mount({toolOutput:{structuredContent:payload}});
  assert.match(mounted.root.innerHTML,first,payload.codexpro_tool);
  assert.match(mounted.root.innerHTML,second,payload.codexpro_tool);
  assert.doesNotMatch(mounted.root.innerHTML, /<script>bad/);
}

// A placeholder toolOutput must not mask the canonical MCP envelope.
const placeholder = mount({toolOutput:{},toolResponseMetadata:{call_tool_result:{structuredContent:bashPayload}}});
assert.match(placeholder.root.innerHTML,/npm run check/);
const partial = mount();
partial.listeners.get("openai:set_globals")({detail:{globals:{toolOutput:{},toolResponseMetadata:{mcp_tool_result:{structuredContent:bashPayload}}}}});
assert.match(partial.root.innerHTML,/npm run check/);
const compact = mount({toolOutput:{...bashPayload,transcript_effective:"compact",stdout:"fixture-hidden-output"}});
assert.match(compact.root.innerHTML,/Compact/);
assert.doesNotMatch(compact.root.innerHTML,/fixture-hidden-output/);
const failure = mount({toolOutput:{...bashPayload,transcript_effective:"full",exitCode:7,terminationReason:"timeout",truncated:true,stderr:"fixture-error"}});
assert.match(failure.root.innerHTML,/timeout/);
assert.match(failure.root.innerHTML,/truncated/);
assert.match(failure.root.innerHTML,/fixture-error/);
const replay = mount({toolOutput:{codexpro_tool:"bash",replayed:true,operation:{id:"op_fixture",state:"completed"}}});
assert.match(replay.root.innerHTML,/not repeated/);
assert.doesNotMatch(replay.root.innerHTML,/Verification needs attention/);
const err = mount({toolOutput:{codexpro_tool:"bash",error:"fixture command rejected"}});
assert.match(err.root.innerHTML,/fixture command rejected/);
console.log("✓ widget smoke test passed");
