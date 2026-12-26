import { type Ctx, h, table } from "./kit";

/* What is still loading, in the shape it comes in: nothing moves when it does, and nothing in it takes the focus. */
type Width = "w1" | "w2" | "w3" | "w4";
type Block =
  "slab" | "badge" | "button" | "field" | "round" | "square" | "bar" | "art";
type Look = Width | Block | `title ${Width}`;
const bone = (look: Look) => h("i", { className: `bone ${look}` });
const times = <T>(n: number, one: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => one(i));
const box = (className: string, ...inside: Node[]) =>
  h("div", { className }, ...inside);

const skeleton = ({ t }: Ctx, ...shape: Node[]) =>
  h(
    "div",
    {
      className: "skeleton",
      role: "status",
      ariaLabel: t("ui.common.loading"),
    },
    h("div", { className: "stack wide", inert: true }, ...shape),
  );

const twoLines = (above: Look = "w2", under: Width = "w3") =>
  box("pair", bone(above), bone(under));
const facts = (n: number) =>
  box("facts", ...times(n, () => box("pair", bone("w1"), bone("w2"))));
const beside = (main: Node[], side: Node[]) =>
  box("split", box("stack wide", ...main), box("view", ...side));
const headed = () =>
  box(
    "head inside",
    box("row between", twoLines("title w3", "w2"), box("row", bone("button"))),
  );

/** A table under its own headings. `marked`: each line begins with a picture. */
export const tableBones = (ctx: Ctx, columns: string[], marked = true) =>
  skeleton(
    ctx,
    table(
      "",
      columns,
      times(5, () =>
        columns.map((name, i) => {
          if (!name) return bone("button");
          if (!marked) return bone("w2");
          if (!i) return box("who", bone("round"), twoLines());
          return bone(i === 2 ? "badge" : "w2");
        }),
      ),
    ),
  );

export const overviewBones = (ctx: Ctx) =>
  skeleton(
    ctx,
    box("stage", box("sky"), box("strip", ...times(3, () => bone("w2")))),
    box("row between", twoLines(), bone("button")),
  );

export const productBones = (ctx: Ctx) =>
  skeleton(
    ctx,
    box(
      "lines wide",
      ...times(3, () =>
        box(
          "product",
          bone("art"),
          box("stack", twoLines("w2", "w1"), bone("w4")),
          box("row", bone("button")),
        ),
      ),
    ),
  );

export const serverBones = (ctx: Ctx) =>
  skeleton(
    ctx,
    box(
      "lines wide",
      ...times(2, () =>
        box(
          "server",
          bone("art"),
          box(
            "stack wide",
            twoLines("w2", "w1"),
            box(
              "gauges",
              ...times(3, () =>
                box("gauge", bone("w1"), bone("w2"), bone("bar")),
              ),
            ),
          ),
        ),
      ),
    ),
  );

export const integrationBones = (ctx: Ctx) =>
  skeleton(
    ctx,
    box(
      "lines",
      ...times(2, () =>
        box(
          "line",
          bone("square"),
          box("grow pair", bone("w2"), bone("w3")),
          bone("badge"),
        ),
      ),
    ),
  );

/** One thing opened: what it is, and beside it its drawing and its facts. */
export const cardBones = (ctx: Ctx) =>
  skeleton(
    ctx,
    headed(),
    beside(
      [
        box(
          "lines",
          ...times(3, () => box("line", bone("square"), twoLines())),
        ),
      ],
      [bone("art"), facts(6)],
    ),
  );

export const settingBones = (ctx: Ctx, groups: [string, number][]) =>
  skeleton(
    ctx,
    box(
      "stack wide aligned",
      ...groups.map(([title, rows]) =>
        h(
          "section",
          { className: "part" },
          h("h3", null, title),
          box(
            "lines",
            ...times(rows, () =>
              box("setting", box("row between", bone("w3"), bone("field"))),
            ),
          ),
        ),
      ),
    ),
  );

export const emailBones = (ctx: Ctx) =>
  skeleton(
    ctx,
    beside(
      [
        box("stack", bone("w1"), bone("field")),
        box("row between", bone("w4"), bone("button")),
        box("stack", bone("title w2"), bone("w1"), bone("field")),
      ],
      [
        box(
          "letter",
          box("who", bone("round"), bone("w3")),
          box("pair", ...times(6, (i) => bone(i % 3 ? "w4" : "w3"))),
        ),
      ],
    ),
  );

export const answerBones = (ctx: Ctx) =>
  skeleton(
    ctx,
    box("found", twoLines("title w3", "w3"), bone("field"), facts(3)),
  );

/** A form that comes in steps. */
export const stepBones = (ctx: Ctx) =>
  skeleton(
    ctx,
    box(
      "wizard split inside",
      box(
        "stack wide",
        bone("title w2"),
        box("row", bone("round"), bone("w3")),
        box("choices", bone("slab"), bone("slab")),
        bone("button"),
        ...times(4, () => box("row", bone("round"), bone("w2"))),
      ),
      box("view", bone("art")),
    ),
  );
