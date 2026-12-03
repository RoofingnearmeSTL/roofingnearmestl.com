// GitHub Actions step outputs / summaries. Values are single-line (newlines are replaced) so a value can never inject
// another output line.
import fs from 'node:fs'

export function setOutput(name, value, env = process.env, max = 2000) {
  const v = String(value ?? '').replace(/[\r\n]+/g, ' ').slice(0, max)
  const line = `${name}=${v}\n`
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, line)
  else process.stdout.write(`::output ${line}`)
}

export function summary(markdown, env = process.env) {
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, markdown + '\n')
}
