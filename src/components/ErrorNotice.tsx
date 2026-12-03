export function ErrorNotice({ message, onDismiss, className = '' }: {
  message: string
  onDismiss: () => void
  className?: string
}) {
  return <div className={'error error-notice ' + className}>
    <p role="alert">{message}</p>
    <button type="button" className="icon close" aria-label="Fechar aviso de erro"
      title="Fechar aviso de erro" onClick={onDismiss}>×</button>
  </div>
}
