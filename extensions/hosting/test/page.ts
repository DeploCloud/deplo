import type { UI } from "@deplocloud/sdk/ui";
import { type HostingHost, json } from "./host";

/** As much of a browser as the pages use: no layout, no styles, no parsing. */
class FakeNode {
  parent: El | null = null;
  constructor(protected own = "") {}
  get textContent(): string {
    return this.own;
  }
  remove() {
    if (this.parent)
      this.parent.childNodes = this.parent.childNodes.filter((n) => n !== this);
    this.parent = null;
  }
  replaceWith(node: FakeNode) {
    const { parent } = this;
    if (!parent) return;
    const at = parent.childNodes.indexOf(this);
    this.remove();
    parent.put(at, [node]);
  }
  before(...nodes: Given[]) {
    this.parent?.put(this.parent.childNodes.indexOf(this), nodes);
  }
}
type Given = FakeNode | string;

const PART = /^([a-z0-9]*)((?:\.[a-z-]+)*)(?:\[([a-z-]+)(?:="([^"]*)")?\])?$/;

export class El extends FakeNode {
  childNodes: FakeNode[] = [];
  className = "";
  id = "";
  hidden = false;
  disabled = false;
  checked = false;
  open = false;
  selected = false;
  type = "";
  min = "";
  max = "";
  step = "";
  validity = { badInput: false };
  style: Record<string, string> = {};
  offsetWidth = 0;
  offsetHeight = 0;
  onclick?: () => unknown;
  oninput?: () => unknown;
  onchange?: () => unknown;
  onclose?: () => unknown;
  private written: string | null = null;
  private attributes = new Map<string, string>();
  private heard: [string, (e: unknown) => unknown][] = [];

  constructor(readonly tag: string) {
    super();
  }
  get children() {
    return this.childNodes.filter((n) => n instanceof El);
  }
  get value(): string {
    if (this.tag !== "select" || this.written !== null)
      return this.written ?? "";
    const options = this.all("option");
    return (options.find((o) => o.selected) ?? options[0])?.value ?? "";
  }
  set value(v: string) {
    this.written = String(v);
  }
  get valueAsNumber() {
    return this.value === "" ? NaN : Number(this.value);
  }
  override get textContent(): string {
    return this.childNodes.map((n) => n.textContent).join("");
  }
  override set textContent(text: string) {
    this.replaceChildren(text);
  }
  get classList() {
    return { add: (name: string) => void (this.className += ` ${name}`) };
  }
  put(at: number, nodes: Given[]) {
    const made = nodes.map((n) =>
      typeof n === "string" ? new FakeNode(n) : n,
    );
    for (const n of made) n.remove();
    for (const n of made) n.parent = this;
    this.childNodes.splice(at, 0, ...made);
  }
  append(...nodes: Given[]) {
    this.put(this.childNodes.length, nodes);
  }
  prepend(...nodes: Given[]) {
    this.put(0, nodes);
  }
  replaceChildren(...nodes: Given[]) {
    for (const n of [...this.childNodes]) n.remove();
    this.append(...nodes);
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  addEventListener(name: string, run: (e: unknown) => unknown) {
    this.heard.push([name, run]);
  }
  /** Heard by the control, then by what is around it. */
  fire(name: "input" | "change") {
    void this[`on${name}`]?.();
    for (const [heard, run] of this.heard) if (heard === name) run({});
    this.parent?.fire(name);
  }
  click() {
    if (!this.disabled) void this.onclick?.();
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, bottom: 0, width: 0 };
  }
  focus() {}
  select() {}
  scrollIntoView() {}
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.onclose?.();
  }

  private is(part: string): boolean {
    const [, tag, classes, name, value] = PART.exec(part) ?? [];
    if (tag === undefined) throw new Error(`"${part}" is not understood here.`);
    const has = name === "open" ? this.open || null : this.getAttribute(name);
    return (
      (!tag || tag === this.tag) &&
      classes
        .split(".")
        .filter(Boolean)
        .every((c) => this.className.split(" ").includes(c)) &&
      (!name || (value === undefined ? has !== null : has === value))
    );
  }
  all(selector: string): El[] {
    const inside = (e: El): El[] =>
      e.children.flatMap((c) => [c, ...inside(c)]);
    const alone = selector.split(",").map((s) => s.trim().split(" + "));
    return inside(this).filter((e) =>
      alone.some(([a, b]) => {
        if (!b) return e.is(a);
        const near = e.parent!.children;
        return e.is(b) && !!near[near.indexOf(e) - 1]?.is(a);
      }),
    );
  }
  querySelectorAll(selector: string) {
    return this.all(selector);
  }
  querySelector(selector: string) {
    return this.all(selector)[0] ?? null;
  }
}
class FakeInput extends El {}
class FakeImage extends El {}

const turn = () => new Promise((done) => setImmediate(done));

/** From now on each answer of `fn` waits until it is let go: the nth function lets the nth go. */
export function held(host: HostingHost, fn: string) {
  const go: (() => void)[] = [];
  const real = host.call.bind(host);
  host.call = (async (name: string, ...rest: [unknown]) => {
    const got = await real(name, ...rest);
    if (name === fn) await new Promise<void>((done) => go.push(done));
    return got;
  }) as typeof host.call;
  return {
    async arrived(n: number) {
      while (go.length < n) await turn();
      return go[n - 1];
    },
  };
}

// What the first page of a test covered: a second one must not take the first's stand-ins for the real thing.
let real: (readonly [string, PropertyDescriptor | undefined])[] | undefined;

/** A page of ours open over `host`, as the person sees it. Undone after the test. */
export async function openPage(
  after: { after(undo: () => void): void },
  host: HostingHost,
  area: string,
  {
    query = {},
    lang = "en",
    who,
  }: {
    query?: Record<string, string>;
    lang?: string;
    who?: { permissions?: string[] };
  } = {},
) {
  const body = new El("body");
  const document = {
    body,
    documentElement: new El("html"),
    title: "",
    hidden: false,
    createElement: (tag: string) =>
      new (tag === "input" ? FakeInput : tag === "img" ? FakeImage : El)(tag),
    createElementNS: (_: string, tag: string) => new El(tag),
    querySelector: (s: string) => body.querySelector(s),
    querySelectorAll: (s: string) => body.querySelectorAll(s),
    getElementById: (id: string) =>
      body.querySelectorAll("").find((e) => e.id === id) ?? null,
  };
  const timers: NodeJS.Timeout[] = [];
  const later = globalThis.setTimeout;
  const globals: Record<string, unknown> = {
    document,
    setTimeout: (...args: Parameters<typeof setTimeout>) => {
      const timer = later(...args);
      timers.push(timer);
      return timer;
    },
    innerWidth: 1280,
    location: { hash: `#/${area}` },
    Node: FakeNode,
    HTMLElement: El,
    HTMLInputElement: FakeInput,
    HTMLImageElement: FakeImage,
  };
  real ??= Object.keys(globals).map(
    (k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const,
  );
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { value, configurable: true });
  after.after(() => {
    // A page left open keeps asking: here it would draw on a document that is gone.
    timers.forEach(clearTimeout);
    for (const [name, was] of real ?? [])
      if (was) Object.defineProperty(globalThis, name, was);
      else delete (globalThis as Record<string, unknown>)[name];
    real = undefined;
  });

  let running = 0;
  const messages: Record<string, string> = json(`locales/${lang}.json`);
  const went: string[] = [];
  const ui = {
    lang,
    brand: { name: "Deplo" },
    query,
    t: (key: string, vars: Record<string, string | number> = {}) =>
      (messages[key] ?? key).replace(/\{(\w+)\}/g, (all, name) =>
        name in vars ? String(vars[name]) : all,
      ),
    call: async (fn: string, input: unknown) => {
      running++;
      try {
        return await host.call(fn, input, who);
      } finally {
        running--;
      }
    },
    navigate: (path: string) => void went.push(path),
    open: (path: string) => void went.push(path),
  } as unknown as UI;

  /** Until nothing the page asked for is still on its way. */
  async function settle() {
    for (let quiet = 0; quiet < 5; quiet++) {
      await turn();
      if (running) quiet = -1;
    }
  }
  const { mount } = await import("../src/ui");
  await settle();
  body.replaceChildren();
  mount(ui);
  await settle();

  const say = (e: El) => e.textContent.trim();
  const seen = (e: El): boolean => !e.hidden && (!e.parent || seen(e.parent));
  const one = (found: El[], what: string) => {
    if (!found.length) throw new Error(`No ${what} in: ${say(body)}`);
    return found.at(-1)!;
  };
  return {
    body,
    went,
    settle,
    text: () => say(body),
    buttons: () => body.all("button").filter(seen).map(say),
    button: (label: string) =>
      one(
        body.all("button").filter((b) => seen(b) && say(b) === label),
        `button "${label}"`,
      ),
    /** The last one with this label: the one of a dialog, when it is open. */
    async press(label: string) {
      void this.button(label).onclick!();
      await settle();
    },
    /** The control of a field, by the name a refusal gives it. */
    control(name: string) {
      const found = body
        .all(`[data-field="${name}"]`)
        .flatMap((f) => f.all("input,select,textarea"));
      const radios = found.filter((c) => c.type === "radio");
      return radios.length
        ? one([radios[0], ...radios.filter((c) => c.checked)], name)
        : one(found, `field "${name}"`);
    },
    async set(name: string, value: string | boolean) {
      let c = this.control(name);
      if (c.type === "radio") {
        const all = body.all(`[data-field="${name}"]`).at(-1)!.all("input");
        c = one(
          all.filter((r) => r.value === value && !r.disabled),
          `choice "${value}" of "${name}"`,
        );
        for (const r of all) r.checked = r === c;
      } else if (typeof value === "boolean") c.checked = value;
      else c.value = value;
      c.fire("input");
      c.fire("change");
      await settle();
    },
    /** What is wrong under a field. */
    wrong: (name: string) =>
      body
        .all(`[data-field="${name}"]`)
        .flatMap((f) => f.all(".field-error"))
        .map(say)
        .join(),
  };
}
