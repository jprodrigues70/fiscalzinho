import { currentMonitor, getCurrentWindow, LogicalSize, monitorFromPoint, PhysicalPosition, PhysicalSize } from '@tauri-apps/api/window'

export interface WindowLayout {
  widgetPosition: PhysicalPosition | null
  expandedSize: LogicalSize | null
  applied: { size: LogicalSize; scale: number } | null
}

export async function resizeWindow(
  view: 'widget' | 'panel' | 'settings' | 'pipeline' | 'notifications',
  layout: WindowLayout,
  win = getCurrentWindow(),
  findMonitor = monitorFromPoint,
  activeMonitor = currentMonitor,
) {
  const current = await win.outerPosition()
  const collapsed = view === 'widget'
  const windowScale = await win.scaleFactor()
  // Windows can report the new DPI before updating the physical client bounds.
  if (layout.applied?.scale === windowScale) {
    const logical = (await win.innerSize()).toLogical(windowScale)
    if (Math.abs(logical.width - layout.applied.size.width) > 1
      || Math.abs(logical.height - layout.applied.size.height) > 1) {
      layout.expandedSize = logical
    }
  }

  if (!collapsed && !layout.widgetPosition) layout.widgetPosition = current
  const restoring = collapsed && layout.widgetPosition !== null
  const desired = restoring ? layout.widgetPosition! : current
  const originalMonitor = restoring ? await findMonitor(desired.x, desired.y) : null
  const monitor = originalMonitor ?? await activeMonitor()
  const scale = monitor?.scaleFactor ?? windowScale
  const preferredWidth = collapsed ? 88 : layout.expandedSize?.width ?? 434
  const preferredHeight = collapsed ? 88 : layout.expandedSize?.height ?? (view === 'panel' ? 500 : 600)
  const width = monitor ? Math.min(preferredWidth, Math.floor(monitor.workArea.size.width / scale)) : preferredWidth
  const height = monitor ? Math.min(preferredHeight, Math.floor(monitor.workArea.size.height / scale)) : preferredHeight
  const size = new LogicalSize(width, height)
  const physical = new PhysicalSize(Math.round(width * scale), Math.round(height * scale))
  let destination = desired
  if (monitor && !originalMonitor) {
    const { position, size } = monitor.workArea
    destination = new PhysicalPosition(
      Math.max(position.x, Math.min(desired.x, position.x + size.width - physical.width)),
      Math.max(position.y, Math.min(desired.y, position.y + size.height - physical.height)),
    )
  }

  if (collapsed) {
    await win.setMinSize(null)
    await win.setResizable(false)
  } else {
    await win.setResizable(true)
    await win.setMinSize(new LogicalSize(Math.min(350, width), Math.min(320, height)))
  }
  if (restoring || destination.x !== current.x || destination.y !== current.y) {
    await win.setPosition(destination)
  }
  await win.setSize(physical)
  if (collapsed) layout.widgetPosition = null
  layout.applied = collapsed ? null : { size, scale }
}
