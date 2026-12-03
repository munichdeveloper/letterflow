type LetterBodyBlock =
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] }

/** Shared by the PDF and preview: list items may occupy lines or separate body paragraphs. */
export function letterBodyBlocks(body: readonly string[]): LetterBodyBlock[] {
  const blocks: LetterBodyBlock[] = []
  for (const paragraph of body) {
    const lines = paragraph.split(/\r\n|\n|\r/)
    const firstItem = lines.findIndex((line) => line.startsWith("- "))
    if (firstItem === -1) {
      blocks.push({ type: "paragraph", text: paragraph })
      continue
    }
    if (firstItem > 0) {
      blocks.push({ type: "paragraph", text: lines.slice(0, firstItem).join("\n") })
    }
    let list = blocks.at(-1)
    if (list?.type !== "list") {
      list = { type: "list", items: [] }
      blocks.push(list)
    }
    for (const line of lines.slice(firstItem)) {
      if (line.startsWith("- ")) list.items.push(line.slice(2))
      else list.items[list.items.length - 1] += `\n${line}`
    }
  }
  return blocks
}
