// Files for a brand-new learning project. Swift gets a hand-written first lesson;
// other languages get a minimal scaffold and the tutor takes it from there.

const SWIFT_LESSON = `// Lesson 1 — Constants, variables and printing
// Press F5 (or the ▶ Run button) to run this file.
// Stuck? Press ⌘L and ask the tutor, e.g. "why doesn't line 14 compile?"

// \`let\` makes a constant: it can never change after you set it.
let name = "James"

// \`var\` makes a variable: you can change it later.
var score = 0
score = score + 10

print("Hello, \\(name)! Your score is \\(score).")

// EXERCISE 1: Try to change \`name\` to something else below. What does the compiler say?
// name = "Alex"

// EXERCISE 2: Swift infers types, but you can write them out too.
let pi: Double = 3.14159
let lives: Int = 3
// Create a constant called \`isLearning\` of type Bool and print it.

// EXERCISE 3: Ask the tutor to "check my exercises" when you're done.
`

const SWIFT_README = `# Learn Swift

A playground for learning Swift with the AgentIDE tutor.

- **Run a file:** F5 (runs \`swift <file>\` in the Run panel)
- **Ask the tutor:** ⌘L — it can open files and leave notes on the exact lines to change
- **Explain code:** select it, right-click → *Tutor: Explain this*
- **Inline edit:** select code and press ⌘K

Ask the tutor for "the next lesson" whenever you're ready and it will create a new file for you.
`

export function starterFiles(language: string): Record<string, string> {
  const lang = language.toLowerCase()
  if (lang === 'swift') return { 'README.md': SWIFT_README, '01-basics.swift': SWIFT_LESSON }
  const ext: Record<string, string> = {
    python: 'py', javascript: 'js', typescript: 'ts', go: 'go', rust: 'rs', ruby: 'rb', c: 'c', 'c++': 'cpp', java: 'java', kotlin: 'kt'
  }
  const e = ext[lang] || 'txt'
  return {
    'README.md': `# Learn ${language}\n\nAsk the tutor (⌘L) for your first lesson. Press F5 to run a file.\n`,
    [`01-start.${e}`]: `${e === 'py' || e === 'rb' ? '#' : '//'} Ask the tutor: "Give me my first ${language} lesson"\n`
  }
}
