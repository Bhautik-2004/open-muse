export function Section(props: {
  title: string
  text: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section>
      <h2 className="text-sm font-semibold">{props.title}</h2>
      <p className="mt-0.5 mb-3 max-w-xl text-sm text-muted-foreground">
        {props.text}
      </p>
      {props.children}
    </section>
  )
}
