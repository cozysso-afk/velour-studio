#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const LOADER_COMMIT = '72b2b96a875fa40e98c32228cd93f629f3b1298c';
const APP_COMMIT = '89a8931f8219fe9c3245cfbc0468932def227fe5';

function gitFile(commit, path) {
  return execFileSync('git', ['show', `${commit}:${path}`], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

function extractRawConstant(source, name) {
  const marker = `const ${name} = String.raw\``;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`Missing ${name} in recovery loader`);
  const valueStart = start + marker.length;
  const valueEnd = source.indexOf('\`;\n', valueStart);
  if (valueEnd < 0) throw new Error(`Unterminated ${name} in recovery loader`);
  return source.slice(valueStart, valueEnd);
}

const recoveryLoader = gitFile(LOADER_COMMIT, 'index.html');
let app = gitFile(APP_COMMIT, 'index.html');

const libraryCss = extractRawConstant(recoveryLoader, 'FIX_CSS');
const libraryHtml = extractRawConstant(recoveryLoader, 'LIBRARY_HTML');
const libraryPatch = extractRawConstant(recoveryLoader, 'PATCH_JS');

const headAssets = `
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="apple-mobile-web-app-title" content="VELOUR">
  <meta name="theme-color" content="#16070e">
  <link rel="apple-touch-icon" sizes="180x180" href="./apple-touch-icon-velour-v2.png?v=1">
  <link rel="icon" type="image/png" href="./apple-touch-icon-velour-v2.png?v=1">
`;

const runtimeScripts = `
<script src="./velour-v3.5.js?v=3503"></script>
<script src="./velour-v4.4.38.js?v=443709"></script>
<script src="./velour-v4.4.38-vault-accept-hotfix.js?v=32"></script>
<script src="./velour-v4.4.38-ui-hierarchy-v2.js?v=5"></script>
<script src="./velour-v4.4.38-state-isolation-hotfix.js?v=1"></script>
<script src="./velour-v4.4.38-state-isolation-reclaim-hotfix.js?v=1"></script>
<script src="./velour-v4.4.38-lock-ui-hotfix.js?v=4"></script>
<script src="./velour-v4.4.38-visual-theme-hotfix.js?v=4"></script>
<script src="./velour-v4.4.38-ui-consolidation-hotfix.js?v=1"></script>
<script src="./velour-v4.4.38-continuity-voice-guard.js?v=6"></script>
<script src="./velour-v4.4.38-continuity-relation-grammar-hotfix.js?v=3"></script>
`;

if (!app.includes('src="cover.PNG"')) {
  throw new Error('Canonical cover replacement marker is missing');
}
app = app.replace('src="cover.PNG"', 'src="./velour-cover-20260911.jpg?v=2"');

// Update the pinned legacy generator without rewriting the storage library.
const startSettings = app.indexOf('    function openSettings()');
const endSettings = app.indexOf('    function buildPrompt(');
if (startSettings < 0 || endSettings < startSettings) throw new Error('Missing settings anchors');
const modelChanges = [
  [app.slice(startSettings,endSettings), "    function closeSettings() { document.getElementById('settingsModal').classList.remove('show'); }\n\n"],
  [
    "Google AI Studio 무료 API Key를 입력하세요. 브라우저에 안전하게 보관됩니다.",
    "API 키와 모델은 이 브라우저에 저장됩니다. 모델만 바꿀 때는 기존 키를 그대로 사용해요."
  ],
  [
    "<option value=\"gemini-3.6-flash\">gemini-3.6-flash (무제한 안정 생성 · 공식 최신 모델)</option>",
    "<option value=\"\" disabled>모델 목록 준비 중</option>"
  ],
  [
    "        const model = 'gemini-3.6-flash';",
    "        const { model, generationConfig } = window.velourGeminiConfig();"
  ],
  [
    ":generateContent?key=${apiKey}",
    ":generateContent"
  ],
  [
    "            generationConfig: {\n                temperature: 0.92,\n                topP: 0.95\n            }",
    "            generationConfig"
  ],
  [
    "headers: { \"Content-Type\": \"application/json\" }",
    "headers: { \"Content-Type\": \"application/json\", \"x-goog-api-key\": apiKey }"
  ],
  [
    "const generated = data.candidates[0].content.parts[0].text;",
    "const generated = (data.candidates[0].content.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');"
  ],
  [
    "응답이 생성되지 않았습니다. (안전 정책 필터에 의해 거절되었거나 입력 설정을 점검해 주세요.)",
    "응답이 생성되지 않았습니다. 생성 진단을 확인해 주세요."
  ]
];
for (const [before,after] of modelChanges) {
  if (!app.includes(before)) throw new Error('Missing model integration anchor: ' + before.slice(0,55));
  app = app.replace(before, () => after);
}

if (!app.includes('</head>')) throw new Error('Canonical head marker is missing');
app = app.replace('</head>', `${libraryCss}\n${headAssets}</head>`);

if (!app.includes('</body>')) throw new Error('Canonical body marker is missing');
app = app.replace(
  '</body>',
  `${libraryHtml}\n<script>\n${libraryPatch}\n</script>\n${runtimeScripts}</body>`,
);

const forbidden = [
  'raw.githubusercontent.com',
  'document.write(',
  'src="cover.PNG"',
];
for (const token of forbidden) {
  if (app.includes(token)) throw new Error(`Canonical output still contains ${token}`);
}

writeFileSync('index.html', app, 'utf8');
console.log('Built canonical GitHub Pages index.html');
