type EventTargetLike = Pick<Window, 'addEventListener' | 'removeEventListener'>

export function disableWebviewContextMenu(target: EventTargetLike = window): () => void {
  const handleContextMenu = (event: Event): void => {
    event.preventDefault()
  }

  target.addEventListener('contextmenu', handleContextMenu, { capture: true })
  return () => {
    target.removeEventListener('contextmenu', handleContextMenu, { capture: true })
  }
}
