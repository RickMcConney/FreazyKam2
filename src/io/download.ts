/** Hand `content` to the browser as a file download named `filename`. The object URL is
 *  revoked a second later, not straight after `click()`: a browser may start reading the
 *  blob only after the click returns (Safari has raced a synchronous revoke).
 *  The type is always plain bytes, so the name stays as given: an iPad puts the extension of a type
 *  it knows after one it does not, and saved .fkam.json. */
export function downloadText(content: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
