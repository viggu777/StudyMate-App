import React, { useMemo, useState } from "react";
import { View, Text } from "react-native";
import { WebView } from "react-native-webview";

// KaTeX from CDN (chat needs network for the backend anyway, so no offline cost).
const KATEX_VERSION = "0.16.11";
const KATEX_CSS = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.css`;
const KATEX_JS = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.js`;

const DISPLAY_RE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g;
const INLINE_TEST_RE = /\$(?!\$)([^$\n]+?)\$|\\\((.+?)\\\)/;
const INLINE_G_RE = /\$(?!\$)([^$\n]+?)\$|\\\((.+?)\\\)/g;

// Avoid treating currency ("costs $5 and $10") as math: single-$ spans only
// count when they contain something mathy (command, operator, brace, etc.).
const MATHY_RE = /[\\^_{}=+\-*/<>|]/;

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function splitBlocks(text) {
  const out = [];
  let last = 0;
  let m;
  DISPLAY_RE.lastIndex = 0;
  while ((m = DISPLAY_RE.exec(text)) !== null) {
    if (m.index > last) out.push({ type: "text", content: text.slice(last, m.index) });
    out.push({ type: "display", content: m[1] !== undefined ? m[1] : m[2] });
    last = m.index + m[0].length;
    if (m[0].length === 0) break; // safety
  }
  if (last < text.length) out.push({ type: "text", content: text.slice(last) });
  return out;
}

function inlineToHtml(block) {
  let html = "";
  let last = 0;
  let m;
  INLINE_G_RE.lastIndex = 0;
  while ((m = INLINE_G_RE.exec(block)) !== null) {
    const isParen = m[0].startsWith("\\(");
    const tex = isParen ? m[2] : m[1];
    if (!isParen && !MATHY_RE.test(tex)) {
      // Not math (e.g. currency) — keep literal text including the $ signs.
      continue;
    }
    html += escapeHtml(block.slice(last, m.index));
    html += `<span class="m" data-tex="${encodeURIComponent(tex)}"></span>`;
    last = m.index + m[0].length;
  }
  html += escapeHtml(block.slice(last));
  return html;
}

const HEIGHT_SCRIPT = `
function postH(){
  try{
    var h=document.documentElement?document.documentElement.scrollHeight:0;
    if(window.ReactNativeWebView){window.ReactNativeWebView.postMessage(String(h));}
  }catch(e){}
}
window.addEventListener('load',function(){setTimeout(postH,60);setTimeout(postH,500);});
setTimeout(postH,800);
`;

function displayHtml(tex, color) {
  const encoded = encodeURIComponent(tex);
  return (
    `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"/>` +
    `<link rel="stylesheet" href="${KATEX_CSS}"/>` +
    `<style>html,body{margin:0;padding:2px 0;background:transparent;}#c{color:${color};font-size:17px;text-align:center;overflow-x:auto;overflow-y:hidden;}</style>` +
    `</head><body><div id="c"></div>` +
    `<script src="${KATEX_JS}"></script><script>` +
    `try{katex.render(decodeURIComponent("${encoded}"),document.getElementById('c'),{throwOnError:false,displayMode:true});}` +
    `catch(e){document.getElementById('c').textContent=decodeURIComponent("${encoded}");}` +
    HEIGHT_SCRIPT +
    `</script></body></html>`
  );
}

function inlineHtml(innerHtml, color, fontSize) {
  return (
    `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"/>` +
    `<link rel="stylesheet" href="${KATEX_CSS}"/>` +
    `<style>html,body{margin:0;padding:0;background:transparent;}#c{color:${color};font-size:${fontSize}px;line-height:20px;}.m{padding:0 1px;}</style>` +
    `</head><body><div id="c">${innerHtml}</div>` +
    `<script src="${KATEX_JS}"></script><script>` +
    `try{document.querySelectorAll('span.m').forEach(function(el){` +
    `try{katex.render(decodeURIComponent(el.getAttribute('data-tex')),el,{throwOnError:false});}` +
    `catch(e){el.textContent=decodeURIComponent(el.getAttribute('data-tex'));}});}` +
    `catch(e){}` +
    HEIGHT_SCRIPT +
    `</script></body></html>`
  );
}

function AutoWebView({ html, style }) {
  const [height, setHeight] = useState(44);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <WebView
      originWhitelist={["*"]}
      source={{ html }}
      style={[{ height, width: "100%", backgroundColor: "transparent" }, style]}
      containerStyle={{ backgroundColor: "transparent" }}
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
      javaScriptEnabled
      domStorageEnabled={false}
      onMessage={(e) => {
        const h = parseInt(e?.nativeEvent?.data, 10);
        if (Number.isFinite(h) && h > 0 && h < 1200) setHeight(h);
      }}
      onError={() => setFailed(true)}
      onHttpError={() => setFailed(true)}
    />
  );
}

/**
 * Renders chat text with LaTeX math via KaTeX.
 * - $$...$$ and \[...\] → centered display equations
 * - $...$ and \(...\) → inline math inside the paragraph
 * - plain text → regular RN <Text> (zero overhead, identical look)
 */
export default function MathText({ text, color = "#1f2937", fontSize = 14, textStyle }) {
  const safe = typeof text === "string" ? text : String(text ?? "");
  const blocks = useMemo(() => {
    const parts = splitBlocks(safe);
    return parts.map((b) => {
      if (b.type === "display") return b;
      const hasInline = INLINE_TEST_RE.test(b.content);
      INLINE_TEST_RE.lastIndex = 0;
      if (!hasInline) return b;
      // Only use the WebView path if at least one span looks like real math.
      let m;
      let real = false;
      INLINE_G_RE.lastIndex = 0;
      while ((m = INLINE_G_RE.exec(b.content)) !== null) {
        if (m[0].startsWith("\\(") || MATHY_RE.test(m[1])) {
          real = true;
          break;
        }
      }
      if (!real) return b;
      return { type: "inline", content: b.content, html: inlineToHtml(b.content) };
    });
  }, [safe]);

  const hasMath = blocks.some((b) => b.type !== "text");
  if (!hasMath) {
    return <Text style={[{ fontSize, color, lineHeight: 20 }, textStyle]}>{safe}</Text>;
  }

  return (
    <View style={{ flex: 1, width: "100%" }}>
      {blocks.map((b, i) => {
        if (b.type === "display") {
          return (
            <AutoWebView
              key={i}
              html={getDisplayHtml(b.content, color)}
              style={{ marginVertical: 4 }}
            />
          );
        }
        if (b.type === "inline") {
          return <AutoWebView key={i} html={inlineHtml(b.html, color, fontSize)} />;
        }
        return (
          <Text key={i} style={[{ fontSize, color, lineHeight: 20 }, textStyle]}>
            {b.content}
          </Text>
        );
      })}
    </View>
  );
}

// Hoisted helper so display HTML isn't rebuilt on every render pass.
const displayCache = new Map();
function getDisplayHtml(tex, color) {
  const key = `${color}::${tex}`;
  let html = displayCache.get(key);
  if (!html) {
    html = displayHtml(tex, color);
    if (displayCache.size > 50) displayCache.clear();
    displayCache.set(key, html);
  }
  return html;
}
