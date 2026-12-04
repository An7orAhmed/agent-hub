import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { HOME, expand, tilde, httpError } from './files.js'
import { IS_MAC, IS_WIN, shellArgs } from './platform.js'
import { startJob } from './manager.js'
import { pinProject } from './workspace.js'
import { broadcast } from './ws.js'

const run = promisify(execFile)
const toolCache = { at: 0, map: {} }

const TOOL_NAMES = ['npm', 'npx', 'flutter', 'python3', 'uv', 'swift', 'xcodebuild', 'java', 'adb', 'git']
const TOOL_TTL = 600000
const isPath = s => s.startsWith('/') || /^[A-Z]:\\/.test(s)

async function toolPath(bin) {
  const [sh, args] = shellArgs(`where ${bin}`)
  const { stdout } = await run(sh, args, { timeout: 15000 }).catch(() => ({ stdout: '' }))
  return stdout.split('\n').map(s => s.trim()).find(isPath) || null
}

async function lookupTools() {
  if (IS_WIN) return Object.fromEntries(await Promise.all(TOOL_NAMES.map(async n => [n, await toolPath(n)])))
  const [sh, args] = shellArgs(`for b in ${TOOL_NAMES.join(' ')}; do printf '%s=%s\\n' "$b" "$(command -v $b)"; done`)
  const { stdout } = await run(sh, args, { timeout: 15000 }).catch(() => ({ stdout: '' }))
  const map = Object.fromEntries(TOOL_NAMES.map(n => [n, null]))
  for (const line of stdout.split('\n')) {
    const at = line.indexOf('=')
    const name = line.slice(0, at)
    const found = line.slice(at + 1).trim()
    if (name in map && isPath(found)) map[name] = found
  }
  return map
}

async function tools() {
  if (Date.now() - toolCache.at < TOOL_TTL) return toolCache.map
  toolCache.pending ??= lookupTools().then(map => {
    Object.assign(toolCache, { map, at: Date.now(), pending: null })
    return map
  })
  return toolCache.at ? toolCache.map : toolCache.pending
}

async function flutterRoot() {
  const bin = (await tools()).flutter
  return bin ? path.dirname(path.dirname(await fsp.realpath(bin).catch(() => bin))) : null
}

async function androidSdk() {
  const candidates = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT]
  const adb = (await tools()).adb
  if (adb) candidates.push(path.dirname(path.dirname(await fsp.realpath(adb).catch(() => adb))))
  candidates.push(path.join(HOME, 'Library', 'Android', 'sdk'), path.join(HOME, 'Android', 'Sdk'), path.join(HOME, 'AppData', 'Local', 'Android', 'Sdk'))
  return candidates.find(c => c && fs.existsSync(path.join(c, 'platforms'))) || null
}

const sh = (cmd, cwd, label) => {
  const [bin, args] = shellArgs(cmd)
  return [bin, args, { cwd, label: label || cmd }]
}

const write = (file, content) => async () => {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  await fsp.writeFile(file, content)
  return `wrote ${tilde(file)}`
}

const gitInit = dir => sh('git init -q -b main && git add -A && git commit -q -m "Initial commit from Agent Hub template" && git log --oneline -1', dir, 'git init and first commit')
const gitCommitIfRepo = dir => sh('if [ -d .git ]; then git add -A && (git diff --cached --quiet || git commit -q -m "Initial commit from Agent Hub template"); else git init -q -b main && git add -A && git commit -q -m "Initial commit from Agent Hub template"; fi; git log --oneline -1', dir, 'git commit')

const ANDROID = { gradle: '9.5.0', agp: '9.3.1', compileSdk: 36, minSdk: 24 }

function androidFiles(dir, name, sdk) {
  const pkg = `com.example.${name.toLowerCase().replace(/[^a-z0-9]/g, '')}`
  const javaDir = path.join(dir, 'app', 'src', 'main', 'java', ...pkg.split('.'))
  return [
    write(path.join(dir, 'settings.gradle.kts'), `pluginManagement {\n  repositories {\n    google()\n    mavenCentral()\n    gradlePluginPortal()\n  }\n}\n\ndependencyResolutionManagement {\n  repositories {\n    google()\n    mavenCentral()\n  }\n}\n\nrootProject.name = "${name}"\ninclude(":app")\n`),
    write(path.join(dir, 'build.gradle.kts'), `plugins {\n  id("com.android.application") version "${ANDROID.agp}" apply false\n}\n`),
    write(path.join(dir, 'gradle.properties'), 'org.gradle.jvmargs=-Xmx2g -Dfile.encoding=UTF-8\nandroid.useAndroidX=true\n'),
    write(path.join(dir, 'local.properties'), `sdk.dir=${sdk}\n`),
    write(path.join(dir, '.gitignore'), '.gradle/\nbuild/\napp/build/\nlocal.properties\n.idea/\n*.iml\n.cxx/\n'),
    write(path.join(dir, 'app', 'build.gradle.kts'), `plugins {\n  id("com.android.application")\n}\n\nandroid {\n  namespace = "${pkg}"\n  compileSdk = ${ANDROID.compileSdk}\n\n  defaultConfig {\n    applicationId = "${pkg}"\n    minSdk = ${ANDROID.minSdk}\n    targetSdk = ${ANDROID.compileSdk}\n    versionCode = 1\n    versionName = "1.0"\n  }\n}\n`),
    write(path.join(dir, 'app', 'src', 'main', 'AndroidManifest.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n  <application android:label="${name}" android:theme="@android:style/Theme.Material.Light">\n    <activity android:name=".MainActivity" android:exported="true">\n      <intent-filter>\n        <action android:name="android.intent.action.MAIN" />\n        <category android:name="android.intent.category.LAUNCHER" />\n      </intent-filter>\n    </activity>\n  </application>\n</manifest>\n`),
    write(path.join(javaDir, 'MainActivity.java'), `package ${pkg};\n\nimport android.app.Activity;\nimport android.os.Bundle;\nimport android.widget.TextView;\n\npublic class MainActivity extends Activity {\n  @Override\n  protected void onCreate(Bundle state) {\n    super.onCreate(state);\n    TextView text = new TextView(this);\n    text.setText("Hello from ${name}");\n    text.setPadding(48, 48, 48, 48);\n    setContentView(text);\n  }\n}\n`)
  ]
}

const FASTAPI_MAIN = 'from fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get("/")\ndef read_root():\n    return {"message": "Hello from FastAPI"}\n'
const PY_MAIN = 'def main():\n    print("Hello from Python")\n\n\nif __name__ == "__main__":\n    main()\n'

const RESEARCH_AGENTS = `# Research workspace rules

This folder is a research and study space. Keep it tidy so a person can read it like a small book.

## Layout
- \`inbox/\` raw drops: PDFs, links, pasted text, screenshots. Never edit, only read and file away.
- \`sources/\` one markdown card per source: \`sources/<short-slug>.md\`.
- \`notes/<topic>/<subtopic>.md\` notes by topic, written in your own words.
- \`study/flashcards.md\` Q and A pairs, one pair per item: \`- Q: ...\` then \`  A: ...\`.
- \`study/questions.md\` open questions as a checklist: \`- [ ] question\`.
- \`glossary.md\` terms as \`- **Term** short meaning\`, sorted A to Z.
- \`INDEX.md\` map of the whole space. Update it after every change.
- \`TASKS.md\` study plan as a checklist.
- \`study.json\` topic and goal. Keep the keys.

## Source card
\`\`\`md
# Title
- Link or file: ...
- Author, year: ...
- Trust: high | medium | low

## Key points
- ...

## Quotes
> ...

## My take
...
\`\`\`

## Rules
- After filing an inbox item, move the original to \`sources/files/\` and link it from its card.
- Every claim in notes links its source card.
- Short sections, bullet points, tables for comparisons, mermaid only when it helps.
- Add new terms to the glossary and new doubts to questions.
- When unsure, add a question instead of guessing.
- Plain simple English.
`

const researchIndex = topic => `# ${topic}

## Topics
_None yet. Drop files in inbox/ and ask the agent to organize._

## Sources
_None yet._

## Next
- Read the inbox
- Build the first notes
`

const researchTasks = topic => `# Study plan: ${topic}

- [ ] Collect first sources in inbox/
- [ ] Organize inbox into source cards
- [ ] Write overview note
- [ ] Make flashcards
- [ ] Quiz myself
`

function researchFiles(dir, name) {
  const topic = name.replace(/[-_]+/g, ' ').replace(/^\w/, c => c.toUpperCase())
  return [
    async () => (await fsp.mkdir(dir), `created ${tilde(dir)}`),
    write(path.join(dir, 'study.json'), JSON.stringify({ topic, goal: '', created: new Date().toISOString().slice(0, 10) }, null, 2) + '\n'),
    write(path.join(dir, 'AGENTS.md'), RESEARCH_AGENTS),
    write(path.join(dir, 'CLAUDE.md'), '@AGENTS.md\n'),
    write(path.join(dir, 'INDEX.md'), researchIndex(topic)),
    write(path.join(dir, 'TASKS.md'), researchTasks(topic)),
    write(path.join(dir, 'glossary.md'), '# Glossary\n\n'),
    write(path.join(dir, 'study', 'flashcards.md'), '# Flashcards\n\n'),
    write(path.join(dir, 'study', 'questions.md'), '# Open questions\n\n'),
    write(path.join(dir, 'inbox', 'links.md'), '# Links\n\nPaste links here, one per line.\n'),
    write(path.join(dir, 'sources', 'files', '.gitkeep'), ''),
    write(path.join(dir, 'notes', '.gitkeep'), ''),
    write(path.join(dir, '.gitignore'), '.DS_Store\n'),
    gitInit(dir)
  ]
}

export const TEMPLATES = [
  { id: 'research', label: 'Research & Study', note: 'Notes, sources, flashcards, AI organized', type: 'research', needs: ['git'], steps: (dir, name) => researchFiles(dir, name) },
  { id: 'react', label: 'React', note: 'Vite + TypeScript', type: 'react', needs: ['npm'], steps: (dir, name, parent) => [sh(`npm create vite@latest ${name} -- --template react-ts --no-interactive`, parent), sh('npm install', dir), gitInit(dir)] },
  { id: 'next', label: 'Next.js', note: 'App Router, TypeScript, Tailwind', type: 'next', needs: ['npx'], steps: (dir, name, parent) => [sh(`npx --yes create-next-app@latest ${name} --ts --eslint --tailwind --app --src-dir --import-alias "@/*" --use-npm --yes`, parent), gitCommitIfRepo(dir)] },
  { id: 'expo', label: 'React Native', note: 'Expo, TypeScript', type: 'expo', needs: ['npx'], steps: (dir, name, parent) => [sh(`npx --yes create-expo-app@latest ${name} --template blank-typescript --yes`, parent), gitCommitIfRepo(dir)] },
  { id: 'flutter', label: 'Flutter', note: 'Android, iOS, web, macOS', type: 'flutter', needs: ['flutter'], snake: true, steps: (dir, name, parent) => [sh(`flutter create --org com.example --platforms=android,ios,web,macos ${name}`, parent), gitCommitIfRepo(dir)] },
  { id: 'fastapi', label: 'FastAPI', note: 'uv, Python', type: 'fastapi', needs: ['uv'], steps: (dir, name, parent) => [sh(`uv init --app --vcs none ${name}`, parent), write(path.join(dir, 'main.py'), FASTAPI_MAIN), sh('uv add fastapi uvicorn', dir), gitInit(dir)] },
  { id: 'python', label: 'Python', note: 'venv and requirements.txt', type: 'python', needs: ['python3'], steps: dir => [async () => (await fsp.mkdir(dir), `created ${tilde(dir)}`), write(path.join(dir, 'main.py'), PY_MAIN), write(path.join(dir, 'requirements.txt'), ''), write(path.join(dir, '.gitignore'), '.venv/\n__pycache__/\n'), sh('python3 -m venv .venv', dir), gitInit(dir)] },
  { id: 'swift', label: 'Swift (Xcode)', note: 'Swift package, opens in Xcode', type: 'swift', needs: ['swift'], mac: true, steps: (dir, name) => [async () => (await fsp.mkdir(dir), `created ${tilde(dir)}`), sh(`swift package init --type executable --name ${name}`, dir), gitInit(dir)] },
  {
    id: 'android', label: 'Android', note: 'Native, Java, Gradle', type: 'android', needs: ['java'], extra: async () => ((await flutterRoot()) && (await androidSdk()) ? null : 'Needs the Android SDK and the Gradle wrapper from Flutter'),
    steps: async (dir, name) => {
      const fr = await flutterRoot()
      const wrap = path.join(fr, 'bin', 'cache', 'artifacts', 'gradle_wrapper')
      const sdk = await androidSdk()
      return [
        async () => (await fsp.mkdir(dir), `created ${tilde(dir)}`),
        ...androidFiles(dir, name, sdk),
        async () => {
          await fsp.cp(path.join(wrap, 'gradlew'), path.join(dir, 'gradlew'))
          await fsp.cp(path.join(wrap, 'gradlew.bat'), path.join(dir, 'gradlew.bat'))
          await fsp.cp(path.join(wrap, 'gradle', 'wrapper', 'gradle-wrapper.jar'), path.join(dir, 'gradle', 'wrapper', 'gradle-wrapper.jar'), { recursive: true })
          await fsp.chmod(path.join(dir, 'gradlew'), 0o755)
          await fsp.writeFile(path.join(dir, 'gradle', 'wrapper', 'gradle-wrapper.properties'), `distributionBase=GRADLE_USER_HOME\ndistributionPath=wrapper/dists\ndistributionUrl=https\\://services.gradle.org/distributions/gradle-${ANDROID.gradle}-bin.zip\nzipStoreBase=GRADLE_USER_HOME\nzipStorePath=wrapper/dists\n`)
          return `Gradle wrapper ${ANDROID.gradle}`
        },
        gitInit(dir)
      ]
    }
  }
]

export async function listTemplates() {
  const t = await tools()
  return Promise.all(TEMPLATES.map(async x => {
    const missing = x.needs.filter(n => !t[n])
    const reason = x.mac && !IS_MAC ? 'macOS only' : missing.length ? `Needs ${missing.join(', ')}` : x.extra ? await x.extra() : null
    return { id: x.id, label: x.label, note: x.note, type: x.type, available: !reason, reason }
  }))
}

export async function createFromTemplate(body) {
  const tpl = TEMPLATES.find(t => t.id === body?.template)
  if (!tpl) throw httpError(400, 'Pick a template')
  const status = (await listTemplates()).find(t => t.id === tpl.id)
  if (!status.available) throw httpError(400, status.reason)
  let name = String(body.name || '').trim()
  if (tpl.snake) name = name.toLowerCase().replace(/[^a-z0-9_]/g, '_')
  if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(name)) throw httpError(400, 'Name: letters, numbers, - and _, starting with a letter')
  const parent = path.resolve(expand(String(body.parent || '~/MyWork')))
  if (parent !== HOME && !parent.startsWith(HOME + path.sep)) throw httpError(400, 'Pick a folder inside your home folder')
  await fsp.mkdir(parent, { recursive: true })
  const dir = path.join(parent, name)
  if (fs.existsSync(dir)) throw httpError(409, `${tilde(dir)} already exists`)
  const steps = await tpl.steps(dir, name, parent)
  const job = startJob(`template:${tpl.id}`, `create ${tpl.label}`, steps, {
    onDone: async j => {
      if (j.status !== 'done' || !fs.existsSync(dir)) return
      await pinProject(dir)
      j.project = tilde(dir)
      broadcast({ type: 'changed', topic: 'tracker', at: Date.now() })
    }
  })
  return { ...job, project: tilde(dir) }
}
