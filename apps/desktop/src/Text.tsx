import Markdown from 'react-markdown'

export function Text({ body }: { body: string }) {
  return (
    <div className="prose">
      <Markdown
        skipHtml
        disallowedElements={['img', 'a', 'iframe', 'video', 'audio', 'script', 'style']}
        unwrapDisallowed
      >
        {body}
      </Markdown>
    </div>
  )
}
