import MarkdownIt from 'markdown-it'

// Keep raw HTML disabled and let markdown-it validate links so a model reply cannot inject executable markup.
// Render single line breaks to preserve the formatting of chat messages.
const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
})

export function renderMarkdown(source: string): string {
  return markdown.render(source)
}
