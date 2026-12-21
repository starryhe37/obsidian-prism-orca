// Builds themes/*.json and terminal/*.json for Obsidian Prism (Orca plugin).
// Zero dependencies; deterministic; writes UTF-8 without BOM.
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");

const hexToRgb = (hex) => {
  const h = String(hex).replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
const rgba = (hex, a) => {
  const [r, g, b] = hexToRgb(hex);
  const alpha = Math.max(0, Math.min(1, Number(a.toFixed(2))));
  return `rgb(${r} ${g} ${b} / ${alpha})`;
};

/** Shared glass token builder: 78 tokens, same key surface as Orca's built-in theme schema. */
function buildTokens(p) {
  const {
    bg, editor, surface, popover, muted, secondarySurface, accentSurface, fg, mutedFg,
    primary, primaryFg, accentFg, accent2,
    green, amber, red, cyan, magenta, yellow, blue, iris,
  } = p;
  const token = (v) => (p.base === "light" ? (Number(v) > 0.55 ? v * 0.86 : v) : v);
  return {
    // Keep the base layer translucent so Orca's native theme background (poster + video)
    // can show through Chat and other outer surfaces, not just through thin gaps.
    // Dark themes need a denser tint to keep light text readable; light themes can
    // give more of the canvas to the bright caustics artwork.
    "--background": rgba(bg, p.base === "light" ? 0.42 : 0.25),
    "--editor-surface": editor,
    "--foreground": fg,
    "--card": surface,
    "--card-foreground": fg,
    "--popover": popover,
    "--popover-foreground": fg,
    "--primary": primary,
    "--primary-foreground": primaryFg,
    "--secondary": secondarySurface,
    "--secondary-foreground": fg,
    "--muted": muted,
    "--muted-foreground": mutedFg,
    "--accent": accentSurface,
    "--accent-foreground": accentFg,
    "--border": rgba(fg, p.base === "light" ? 0.14 : 0.10),
    "--floating-border": rgba(primary, p.base === "light" ? 0.42 : 0.46),
    "--menu-separator": rgba(fg, 0.10),
    "--input": rgba(fg, p.base === "light" ? 0.22 : 0.16),
    "--ring": p.id === "obsidian-horizon" ? cyan : primary,
    "--chart-1": primary,
    "--chart-2": accent2,
    "--chart-3": cyan,
    "--chart-4": green,
    "--chart-5": amber,
    "--sidebar": editor,
    "--sidebar-foreground": fg,
    "--sidebar-primary": primary,
    "--sidebar-primary-foreground": primaryFg,
    "--sidebar-accent": secondarySurface,
    "--sidebar-accent-foreground": accentFg,
    "--sidebar-border": rgba(fg, p.base === "light" ? 0.12 : 0.08),
    "--sidebar-ring": primary,
    "--worktree-sidebar": editor,
    "--worktree-sidebar-foreground": fg,
    "--worktree-sidebar-accent": secondarySurface,
    "--worktree-sidebar-accent-foreground": accentFg,
    "--worktree-sidebar-border": rgba(fg, p.base === "light" ? 0.12 : 0.08),
    "--worktree-sidebar-section-divider": rgba(fg, 0.10),
    "--worktree-sidebar-ring": primary,
    "--worktree-sidebar-active": rgba(primary, p.base === "light" ? 0.12 : 0.16),
    "--worktree-sidebar-active-border": rgba(primary, p.base === "light" ? 0.5 : 0.62),
    "--host-badge": rgba(accent2, p.base === "light" ? 0.14 : 0.18),
    "--host-badge-foreground": token(accent2),
    "--tab-bar": editor,
    "--tab-active": surface,
    "--tab-active-foreground": fg,
    "--tab-inactive": editor,
    "--tab-inactive-foreground": mutedFg,
    "--split-divider": rgba(fg, p.base === "light" ? 0.12 : 0.10),
    "--split-divider-hover": primary,
    "--chat-user-message": rgba(secondarySurface, p.base === "light" ? 0.9 : 0.86),
    "--chat-bold-foreground": fg,
    "--chat-muted-foreground": mutedFg,
    "--chat-inline-code": rgba(primary, p.base === "light" ? 0.10 : 0.13),
    "--chat-inline-code-foreground": token(primary),
    "--chat-inline-code-border": p.base === "light" ? rgba(primary, 0.22) : "transparent",
    "--chat-code-block": rgba(editor, p.base === "light" ? 0.9 : 0.86),
    "--chat-selection": rgba(primary, p.base === "light" ? 0.22 : 0.32),
    "--chat-selection-foreground": fg,
    "--text-link": token(primary),
    "--theme-accent-foreground": primaryFg,
    "--editor-selection": rgba(accent2, p.base === "light" ? 0.20 : 0.22),
    "--diff-added": green,
    "--diff-added-background": rgba(green, 0.12),
    "--diff-added-emphasis": rgba(green, 0.24),
    "--diff-added-gutter": rgba(green, 0.5),
    "--diff-removed": red,
    "--diff-removed-background": rgba(red, 0.13),
    "--diff-removed-emphasis": rgba(red, 0.26),
    "--diff-removed-gutter": rgba(red, 0.52),
    "--git-decoration-added": green,
    "--git-decoration-modified": amber,
    "--git-decoration-deleted": red,
    "--git-decoration-renamed": iris,
    "--git-decoration-untracked": cyan,
    "--git-decoration-copied": magenta,
    "--git-decoration-ignored": mutedFg,
  };
}

const rule = (name, scope, settings) => ({ name, scope, settings });

function buildTokenColors(s) {
  return [
    rule("Comments", ["comment", "punctuation.definition.comment"], { foreground: s.comment, fontStyle: "italic" }),
    rule("Doc comments and JSDoc tags", ["comment.block.documentation", "storage.type.class.jsdoc", "entity.name.tag.jsdoc"], { foreground: s.doc, fontStyle: "italic" }),
    rule("Control keywords", ["keyword.control", "keyword.control.flow", "keyword.control.import", "keyword.control.export"], { foreground: s.control }),
    rule("Keywords and storage", ["keyword", "storage", "storage.type", "storage.modifier"], { foreground: s.keyword }),
    rule("Operators", ["keyword.operator", "keyword.operator.assignment", "keyword.operator.arithmetic", "keyword.operator.logical"], { foreground: s.operator }),
    rule("Types and classes", ["entity.name.type", "entity.name.class", "entity.name.interface", "entity.name.namespace", "entity.other.inherited-class", "support.type", "support.class"], { foreground: s.type }),
    rule("Primitive and builtin types", ["support.type.primitive", "support.type.builtin"], { foreground: s.primitive }),
    rule("Functions and methods", ["entity.name.function", "support.function", "meta.function-call"], { foreground: s.func }),
    rule("Decorators and annotations", ["meta.decorator", "entity.name.function.decorator", "punctuation.decorator", "storage.type.annotation"], { foreground: s.decorator, fontStyle: "italic" }),
    rule("Strings", ["string", "punctuation.definition.string"], { foreground: s.string }),
    rule("Template interpolation", ["punctuation.definition.template-expression", "punctuation.section.embedded"], { foreground: s.interp }),
    rule("Escapes and regex", ["constant.character.escape", "string.regexp"], { foreground: s.escape }),
    rule("Numbers and language constants", ["constant.numeric", "constant.language", "support.constant"], { foreground: s.number }),
    rule("Custom constants", ["constant", "variable.other.constant", "entity.name.constant"], { foreground: s.constant }),
    rule("Variables and identifiers", ["variable", "entity.name", "meta.identifier"], { foreground: s.variable }),
    rule("Language variables", ["variable.language", "variable.language.this", "variable.language.self"], { foreground: s.languageVar, fontStyle: "italic" }),
    rule("Parameters", ["variable.parameter"], { foreground: s.parameter, fontStyle: "italic" }),
    rule("Object properties and keys", ["variable.other.property", "variable.other.object.property", "meta.object-literal.key", "support.type.property-name"], { foreground: s.property }),
    rule("JSON and YAML keys", ["support.type.property-name.json", "entity.name.tag.yaml"], { foreground: s.jsonKey }),
    rule("HTML and XML tags", ["entity.name.tag", "punctuation.definition.tag"], { foreground: s.tag }),
    rule("JSX and TSX components", ["support.class.component"], { foreground: s.component }),
    rule("Tag attributes", ["entity.other.attribute-name"], { foreground: s.attr, fontStyle: "italic" }),
    rule("CSS selectors", ["entity.other.attribute-name.class.css", "entity.other.attribute-name.id.css", "entity.other.attribute-name.pseudo-class.css"], { foreground: s.cssClass }),
    rule("CSS properties", ["support.type.property-name.css"], { foreground: s.cssProp }),
    rule("CSS units", ["keyword.other.unit"], { foreground: s.unit }),
    rule("Markdown headings", ["markup.heading", "entity.name.section", "punctuation.definition.heading.markdown"], { foreground: s.heading, fontStyle: "bold" }),
    rule("Markdown bold", ["markup.bold"], { foreground: s.variable, fontStyle: "bold" }),
    rule("Markdown italic", ["markup.italic"], { foreground: s.parameter, fontStyle: "italic" }),
    rule("Markdown strikethrough", ["markup.strikethrough"], { foreground: s.comment, fontStyle: "strikethrough" }),
    rule("Markdown quote", ["markup.quote"], { foreground: s.comment, fontStyle: "italic" }),
    rule("Markdown links", ["markup.underline.link", "string.other.link"], { foreground: s.link, fontStyle: "underline" }),
    rule("Markdown raw code", ["markup.inline.raw", "markup.fenced_code.block", "markup.raw"], { foreground: s.string }),
    rule("Markdown list punctuation", ["punctuation.definition.list.begin.markdown"], { foreground: s.heading }),
    rule("Diff inserted", ["markup.inserted"], { foreground: s.inserted }),
    rule("Diff deleted", ["markup.deleted"], { foreground: s.deleted }),
    rule("Diff changed", ["markup.changed"], { foreground: s.changed }),
    rule("Invalid", ["invalid", "invalid.illegal"], { foreground: s.deleted, fontStyle: "underline" }),
    rule("Punctuation and braces", ["punctuation", "meta.brace", "punctuation.separator", "punctuation.terminator"], { foreground: s.punct }),
  ];
}

const palettes = [
  {
    id: "obsidian-horizon", title: "Obsidian Horizon", base: "dark",
    bg: "#0B0B0E", editor: "#0B0B0E", surface: "#141418", popover: "#17181E", muted: "#141418",
    secondarySurface: "#1C1C22", accentSurface: "#23242B", fg: "#F2F2F5", mutedFg: "#A2A3AF",
    primary: "#86B3FA", primaryFg: "#06101F", accentFg: "#9CC4FF", accent2: "#B39AE8",
    green: "#84D8BC", amber: "#F3BE7A", red: "#F08792", cyan: "#83CFE5", magenta: "#B48CF2", yellow: "#E8C77A", blue: "#86B3FA", iris: "#B39AE8",
    syntax: {
      comment: "#8A8DA1", doc: "#B39AE8", control: "#A8C6FF", keyword: "#B39AE8", operator: "#A8C6FF",
      type: "#83CFE5", primitive: "#7FD3FF", func: "#86B3FA", decorator: "#F3BE7A", string: "#84D8BC",
      interp: "#B39AE8", escape: "#83CFE5", number: "#F3BE7A", constant: "#F6C98A", variable: "#E7E7F2",
      languageVar: "#F08792", parameter: "#CCD1FB", property: "#C9D6EA", jsonKey: "#83CFE5", tag: "#FFA6AC",
      component: "#83CFE5", attr: "#F3BE7A", cssClass: "#83CFE5", cssProp: "#B39AE8", unit: "#F3BE7A",
      heading: "#86B3FA", link: "#83CFE5", inserted: "#84D8BC", deleted: "#F08792", changed: "#F3BE7A", punct: "#999BAC",
    },
    ansi: {
      black: "#8A8DA1", red: "#F08792", green: "#84D8BC", yellow: "#E8C77A", blue: "#86B3FA", magenta: "#B39AE8", cyan: "#83CFE5", white: "#EDF1F7",
      brightBlack: "#8A99B0", brightRed: "#FFA6AC", brightGreen: "#8AEED0", brightYellow: "#F6D79A", brightBlue: "#ADCFFF", brightMagenta: "#CDB3FF", brightCyan: "#8AD9FD", brightWhite: "#FFFFFF",
    },
  },
  {
    id: "horizon-light", title: "Horizon Light", base: "light",
    bg: "#EEF3F9", editor: "#F8F8FC", surface: "#FFFFFF", popover: "#FFFFFF", muted: "#E7EEF6",
    secondarySurface: "#E8F0F9", accentSurface: "#DCE9F8", fg: "#0F1A2E", mutedFg: "#4A5B74",
    primary: "#2563EB", primaryFg: "#FFFFFF", accentFg: "#0B4FBF", accent2: "#0284C7",
    green: "#126F59", amber: "#954C17", red: "#C0392B", cyan: "#176686", magenta: "#7940A6", yellow: "#92400E", blue: "#295DAF", iris: "#7C3AED",
    syntax: {
      comment: "#5B6B82", doc: "#176686", control: "#7C3AED", keyword: "#6D28D9", operator: "#295DAF",
      type: "#176686", primitive: "#0670A8", func: "#295DAF", decorator: "#954C17", string: "#126F59",
      interp: "#7940A6", escape: "#176686", number: "#954C17", constant: "#9A3412", variable: "#16233A",
      languageVar: "#B91C1C", parameter: "#0B4FBF", property: "#24344D", jsonKey: "#176686", tag: "#BE123C",
      component: "#176686", attr: "#92400E", cssClass: "#176686", cssProp: "#6D28D9", unit: "#92400E",
      heading: "#295DAF", link: "#295DAF", inserted: "#126F59", deleted: "#C0392B", changed: "#954C17", punct: "#475569",
    },
    ansi: {
      black: "#1E293B", red: "#C0392B", green: "#126F59", yellow: "#92400E", blue: "#295DAF", magenta: "#7940A6", cyan: "#176686", white: "#334155",
      brightBlack: "#475569", brightRed: "#C0392B", brightGreen: "#126F59", brightYellow: "#954C17", brightBlue: "#2563EB", brightMagenta: "#7940A6", brightCyan: "#176686", brightWhite: "#0F172A",
    },
  },
];

// Keep native terminal, editor and application slots paired for each scheme.
for(const p of palettes.slice()){
  const dark=p.base==="dark";
  const colors=dark?{
    bg:"#161310",editor:"#161310",surface:"#211D19",popover:"#27211D",muted:"#241F1A",
    secondarySurface:"#2C2620",accentSurface:"#3D3026",fg:"#F6EBDA",mutedFg:"#BDAB99",
    primary:"#F1B780",primaryFg:"#27190B",accentFg:"#F7C695",accent2:"#CEA791",
  }:{
    bg:"#F2EADB",editor:"#FCF6EB",surface:"#FFF9EF",popover:"#FFF9F0",muted:"#EDE2D1",
    secondarySurface:"#EEE3D3",accentSurface:"#E9D6BA",fg:"#372C22",mutedFg:"#695847",
    primary:"#914A1E",primaryFg:"#FFFFFF",accentFg:"#783D17",accent2:"#8D5340",
  };
  palettes.push({...p,...colors,id:"alabaster-"+p.base,backdrop:p.id,
    syntax:{...p.syntax,comment:colors.mutedFg,variable:colors.fg,func:colors.primary,keyword:dark?"#EDAB96":"#914236",string:dark?"#BFD59C":"#43652F"},
    ansi:{...p.ansi,black:dark?"#AD9986":"#382B1F",white:dark?"#F5E9D7":"#493628",yellow:colors.primary,green:dark?"#BFD59C":"#43652F"}});
}

const verify=process.argv.includes("--verify");
function emit(group,id,value){
  const file=path.join(ROOT,group,id+".json"),data=JSON.stringify(value,null,2)+"\n";
  if(verify){
    if(fs.readFileSync(file,"utf8").replaceAll("\r\n","\n")!==data)throw Error("Outdated theme "+file);
  }else{
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data,"utf8");
  }
}

for (const p of palettes) {
  const theme = {
    schemaVersion: 1,
    base: p.base,
    tokens: buildTokens(p),
    background: {
      path: `images/${p.backdrop??p.id}.webp`,
      videoPath: `images/${p.backdrop??p.id}.mp4`,
      opacity: 1,
      size: "cover",
      position: "center",
    },
    tokenColors: buildTokenColors(p.syntax),
  };
  emit("themes",p.id,theme);
  const t = p.ansi;
  const terminal = {
    schemaVersion: 1,
    mode: p.base,
    terminal: {
      foreground: p.fg,
      background: p.editor,
      cursor: p.primary,
      black: t.black, red: t.red, green: t.green, yellow: t.yellow,
      blue: t.blue, magenta: t.magenta, cyan: t.cyan, white: t.white,
      brightBlack: t.brightBlack, brightRed: t.brightRed, brightGreen: t.brightGreen, brightYellow: t.brightYellow,
      brightBlue: t.brightBlue, brightMagenta: t.brightMagenta, brightCyan: t.brightCyan, brightWhite: t.brightWhite,
    },
  };
  emit("terminal",p.id,terminal);
  console.log("themes:", p.id, Object.keys(theme.tokens).length, "tokens,", theme.tokenColors.length, "rules");
}
