import type { Analysis } from './schema'

export function toJson(result: Analysis): string {
  return JSON.stringify(result, null, 2)
}

export function downloadJson(result: Analysis): void {
  const blob = new Blob([toJson(result)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${result.document.fileName.replace(/\.pdf$/i, '')}.insight.json`
  document.body.append(link)
  link.click()
  link.remove()
  // Revoke later: some browsers start the download asynchronously after click().
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
