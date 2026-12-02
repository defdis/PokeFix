import {ipcMain, webContents} from 'electron';
import {IPC_MAIN_CHANNELS} from '../common/constants';
import {isRegisteredWebview} from './webview-registry';

interface CaptureRegionArgs {
  webContentsId?: number;
  rect?: {x: number; y: number; width: number; height: number};
}

/**
 * Region screenshot of a registered preview webview — used by the annotator's
 * "select area" tool to attach a cropped shot to the chat. Rect is in CSS px
 * relative to the guest viewport (same coords as the selection overlay).
 */
export const initRegionCapture = (): void => {
  ipcMain.handle(IPC_MAIN_CHANNELS.CAPTURE_REGION, async (_event, args: CaptureRegionArgs) => {
    try {
      const {webContentsId, rect} = args ?? {};
      if (typeof webContentsId !== 'number' || !rect) {
        return {ok: false as const, error: 'bad-args'};
      }
      if (!isRegisteredWebview(webContentsId)) {
        return {ok: false as const, error: 'unknown-webview'};
      }
      const wc = webContents.fromId(webContentsId);
      if (!wc) {
        return {ok: false as const, error: 'no-webcontents'};
      }
      const x = Math.max(0, Math.floor(rect.x));
      const y = Math.max(0, Math.floor(rect.y));
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      const image = await wc.capturePage({x, y, width, height});
      if (image.isEmpty()) {
        return {ok: false as const, error: 'empty-capture'};
      }
      return {
        ok: true as const,
        dataUrl: image.toDataURL(),
        width: image.getSize().width,
        height: image.getSize().height,
      };
    } catch (error) {
      return {ok: false as const, error: error instanceof Error ? error.message : String(error)};
    }
  });
};
