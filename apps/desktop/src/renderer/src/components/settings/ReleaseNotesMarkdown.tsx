import Markdown from 'react-markdown'

export function ReleaseNotesMarkdown({ children }: { readonly children: string }) {
  return (
    <div className="prose-cowoo text-sm">
      <Markdown
        skipHtml
        disallowedElements={['img']}
        components={{
          a: ({ href, children: linkChildren }) => (
            <a
              href={href}
              onClick={(event) => {
                event.preventDefault()
                if (href) void window.cowooDesktop?.openExternalUrl(href)
              }}
            >
              {linkChildren}
            </a>
          )
        }}
      >
        {children}
      </Markdown>
    </div>
  )
}
