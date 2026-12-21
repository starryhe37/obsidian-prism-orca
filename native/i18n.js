import {messages} from "./messages.js";

export const languages = Object.freeze({
  "en": "English",
  "auto": "Follow Orca",
  "zh": "简体中文",
  "zh-Hant": "繁體中文（台灣）",
  "ko": "한국어",
  "ja": "日本語",
  "es": "Español",
  "fr": "Français",
  "pt": "Português (Brasil)",
  "ru": "Русский",
  "tr": "Türkçe",
  "de": "Deutsch"
});
const columns = ["en","ja","ko","es","fr","pt","ru","tr","de","zh-Hant"];
let current = "en";

export function resolveLanguage(preference, host = globalThis.document?.documentElement?.lang) {
  if (preference !== "auto") return Object.hasOwn(languages, preference) ? preference : "en";
  const tag = String(host || "").split("/").pop().toLowerCase().replaceAll("_","-");
  if (/^zh-(hant|tw|hk|mo)(-|$)/.test(tag)) return "zh-Hant";
  const base = tag.split("-")[0];
  return base !== "auto" && Object.hasOwn(languages,base) ? base : "en";
}
export function setLanguage(preference) {
  const next = resolveLanguage(preference);
  if (next === current) return false;
  current = next;
  return true;
}
export function locale() { return current === "pt" ? "pt-BR" : current; }
export function msg(key) {
  if (current === "zh" || !Object.hasOwn(messages,key)) return key;
  const values = messages[key];
  return values[columns.indexOf(current)] || values[0];
}
export function botStatus(text) {
  const running = /^(\d+) 项运行中$/.exec(text);
  return running ? running[1]+msg(" 项运行中") : msg(text);
}
