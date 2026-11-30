import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// Run the actual production form script, not a duplicate implementation.
const html = fs.readFileSync("start.html", "utf8");
const match = html.match(/<script>\s*(\(function \(\) \{[\s\S]*?\}\)\(\);)\s*<\/script>/);
assert(match && match[1], "The real enquiry form must keep its handler");
const names = ["Website", "Visualisation", "Film or 360° tour", "Not sure yet"];

async function scenario(preset, sequence, expected, mode) {
  let onSubmit, payload;
  const buttons = names.map(value => ({
    value, selected: false,
    getAttribute(key) {
      return key === "data-value" ? this.value :
        key === "aria-pressed" ? String(this.selected) : null;
    },
    setAttribute(key, value) { if (key === "aria-pressed") this.selected = value === "true"; },
    closest(selector) { return selector === ".s-chip" ? this : null; }
  }));
  const group = {
    getAttribute(key) { return key === "data-multi" ? "true" : null; },
    addEventListener(type, cb) { if (type === "click") this.click = cb; },
    querySelector(selector) {
      if (selector === '[data-value="Not sure yet"]') return buttons[3];
      return null;
    },
    querySelectorAll(selector) { return selector === ".s-chip" ? buttons : []; }
  };
  const formClass = new Set();
  const form = {
    querySelectorAll(selector) {
      if (selector === ".s-chips") return [group];
      if (selector === '[data-group="need"] [aria-pressed="true"]') return buttons.filter(b => b.selected);
      return [];
    },
    querySelector(selector) {
      if (selector.startsWith('[data-group="need"] [data-value=')) {
        const name = selector.match(/data-value="([^"]+)"/)?.[1];
        return buttons.find(b => b.value === name) || null;
      }
      if (selector === '[type="submit"]') return {disabled: false};
      if (selector === ".s-done") return {focus() {}};
      return null;
    },
    addEventListener(event, callback) { if (event === "submit") onSubmit = callback; },
    classList: {
      add(key) { formClass.add(key); },
      contains(key) { return formClass.has(key); }
    },
    elements: { email: {focus() {}}, message: {focus() {}} }
  };
  const document = {
    referrer: "", documentElement: {lang: "en"},
    getElementById(id) {
      return id === "brief" ? form : id === "briefStatus" ?
        {textContent: "", className: ""} : {href: ""};
    }
  };
  class FakeFormData {
    get(key) {
      return {
        name: "Test", email: "hello@example.org",
        message: "We would like to discuss a prospective architectural project.",
        website: ""
      }[key] || "";
    }
  }
  const inquiry = { send: async body => { payload = body; return {ok: true}; }, t: key => key };
  vm.runInNewContext(match[1], {
    document, location: {
      origin: "https://www.atmosferi.com",
      pathname: "/start.html", search: preset ? "?from=" + preset : ""
    },
    URLSearchParams, FormData: FakeFormData, AtmosferiInquiry: inquiry, Date, Array
  }, {timeout: 1000});

  for (const name of sequence) {
    const chip = buttons.find(b => b.value === name);
    assert(chip, "Expected clickable chip: " + name);
    assert.equal(typeof group.click, "function", "The form must register its real click handler");
    group.click({ target: chip });
  }
  const picked = buttons.filter(b => b.selected).map(b => b.value);
  assert.deepEqual(picked, expected, "Selected chips should be consistent after " + sequence.join(" / "));
  assert.equal(typeof onSubmit, "function");
  await onSubmit({preventDefault() {}});
  assert.equal(payload.mode, mode, "Keep correct API-compatible service mode");
  assert.deepEqual(Array.from(payload.details.needs), expected, "Save the exact confirmed selections");
  assert(formClass.has("is-done"), "The success view should be displayed");
}

await scenario("", ["Not sure yet"], ["Not sure yet"], "web");
await scenario("", ["Website", "Not sure yet"], ["Not sure yet"], "web");
await scenario("", ["Not sure yet", "Visualisation"], ["Visualisation"], "viz");
await scenario("", ["Not sure yet", "Film or 360° tour"], ["Film or 360° tour"], "viz");
await scenario("", ["Website", "Visualisation"], ["Website", "Visualisation"], "web");
await scenario("", ["Website", "Visualisation", "Film or 360° tour"],
  ["Website", "Visualisation", "Film or 360° tour"], "web");
await scenario("", ["Website", "Visualisation", "Not sure yet", "Website"], ["Website"], "web");
await scenario("viz", ["Not sure yet"], ["Not sure yet"], "web");
await scenario("film", ["Website"], ["Website", "Film or 360° tour"], "web");
await scenario("web", ["Website"], [], "web");
await scenario("", ["Not sure yet", "Not sure yet"], [], "web");

assert(html.includes('chip.getAttribute("data-value") === "Not sure yet"'));
assert(html.includes('group.querySelector(\'[data-value="Not sure yet"]\')'));
console.log("Enquiry service chip tests passed: unsure is exclusive; multiple real services remain combinable.");
