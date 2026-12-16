import MarkdownIt from 'markdown-it'

// 模型答复是 Markdown。关闭原始 HTML 并依赖 markdown-it 的链接校验，避免把模型输出
// 当成可执行标签注入页面；单换行按换行显示，符合对话文本的排版习惯。
const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
})

export function renderMarkdown(source: string): string {
  return markdown.render(source)
}
