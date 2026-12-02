import {useEffect, useMemo, useRef, useState} from 'react';
import {useDispatch, useSelector} from 'react-redux';

import {setAnnotatorOpen, selectIsAnnotatorOpen} from 'renderer/store/features/annotator';
import {webViewPubSub} from 'renderer/lib/pubsub';
import {emitAgentChatSend} from 'renderer/lib/agentChatBus';

interface BarConfig {
  cssClasses: boolean;
  fullText: boolean;
  computedStyles: boolean;
  clearAfterCopy: boolean;
  clearAfterSend: boolean;
}

const DEFAULT_CONFIG: BarConfig = {
  cssClasses: true,
  fullText: true,
  computedStyles: false,
  clearAfterCopy: true,
  clearAfterSend: true,
};

const CONFIG_STORAGE_KEY = 'baAnnotatorBarConfig';
const POS_STORAGE_KEY = 'baAnnotatorBarPos';

const loadBarPos = (): {x: number; y: number} | null => {
  try {
    const raw = window.localStorage.getItem(POS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as {x: number; y: number}) : null;
  } catch {
    return null;
  }
};

interface BarEntry {
  index: number;
  tag: string;
  text: string;
  selector: string;
  feedback: string;
  styles?: string;
  attributes?: string;
  html?: string;
  position?: {x: number; y: number; width: number; height: number};
  /** Device label the mark was made in, e.g. "iPhone 12 Pro". */
  device: string;
  /** webContents id, needed to route removal back to the right preview. */
  webviewId: string;
  /** Preview URL for the markdown export. */
  url: string;
  /** Preview CSS size, for the markdown export header. */
  viewport: string;
}

const listWebviews = () => Array.from(document.querySelectorAll<Electron.WebviewTag>('webView'));

// Inline stroke glyphs instead of @iconify/react: the icon CDN
// (api.iconify.design) is unreachable on this network setup (000 via the
// transit), so network-fetched `ph:` icons silently render empty.
const GLYPH_PATHS: Record<string, React.ReactNode> = {
  eye: (
    <>
      <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeSlash: (
    <>
      <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" opacity="0.45" />
      <path d="M4 4l16 16" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  check: <path d="M4 12.5 9.5 18 20 6.5" />,
  pencil: <path d="M4 20l.9-3.6L16.2 5.1a2 2 0 0 1 2.8 0l-.1-.1a2 2 0 0 1 0 2.8L7.6 19.1 4 20Z" />,
  undo: (
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14" />
      <path d="M10 10.5v6.5M14 10.5v6.5" />
    </>
  ),
  list: (
    <>
      <path d="M9 6h12M9 12h12M9 18h12" />
      <path d="M4.5 5.5h.01M4.5 11.5h.01M4.5 17.5h.01" strokeWidth="3" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <circle cx="12" cy="12" r="7.5" opacity="0.6" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" />
    </>
  ),
  x: <path d="M5 5l14 14M19 5L5 19" />,
  crosshair: (
    <>
      <circle cx="12" cy="12" r="6.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
    </>
  ),
  grip: (
    <>
      {[6, 12, 18].flatMap((cy) => [
        <circle key={`a${cy}`} cx="9" cy={cy} r="1.5" fill="currentColor" stroke="none" />,
        <circle key={`b${cy}`} cx="15" cy={cy} r="1.5" fill="currentColor" stroke="none" />,
      ])}
    </>
  ),
  send: <path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z" />,
  region: <rect x="3.5" y="6" width="17" height="12" rx="1.5" strokeDasharray="3.4 2.6" />,
  spinner: (
    <g className="origin-center animate-spin">
      <circle cx="12" cy="12" r="9" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </g>
  ),
  folder: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    </>
  ),
};

const BarGlyph = ({
  name,
  fontSize = 19,
  className,
}: {
  name: string;
  fontSize?: number;
  className?: string;
}) => (
  <svg
    viewBox="0 0 24 24"
    width={fontSize}
    height={fontSize}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    {GLYPH_PATHS[name] ?? null}
  </svg>
);

// The bar mirrors MarkAgent: a single dark capsule docked at the bottom of
// the window with a collapsible list of every mark in all previews. It owns
// no mode state of its own — closing the capsule turns the whole mode off.
const AnnotatorBar = () => {
  const isOpen = useSelector(selectIsAnnotatorOpen);
  const dispatch = useDispatch();
  const [expanded, setExpanded] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [copied, setCopied] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pickMode, setPickMode] = useState(false);
  const [barPos, setBarPos] = useState<{x: number; y: number} | null>(loadBarPos);
  const [dragging, setDragging] = useState(false);
  const dragOffsetRef = useRef<{dx: number; dy: number} | null>(null);
  const barPosSavedRef = useRef(barPos);
  barPosSavedRef.current = barPos;
  const [regionMode, setRegionMode] = useState(false);
  const [entries, setEntries] = useState<BarEntry[]>([]);
  const barRef = useRef<HTMLDivElement | null>(null);
  const [editingIndex, setEditingIndex] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [canRestore, setCanRestore] = useState(false);
  const [showTour, setShowTour] = useState(
    () => window.localStorage.getItem('baAnnotatorOnboardingDismissed') == null
  );
  const [config, setConfig] = useState<BarConfig>(() => {
    try {
      const stored = window.localStorage.getItem(CONFIG_STORAGE_KEY);
      return stored === null ? DEFAULT_CONFIG : (JSON.parse(stored) as BarConfig);
    } catch (error) {
      return DEFAULT_CONFIG;
    }
  });
  // Mirror of `hidden` and `config` for the poll loop (avoids re-arming it).
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    setExpanded(false);
    setShowSettings(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setEntries([]);
      return undefined;
    }
    let disposed = false;
    // Per-webview probe cache: skip the expensive fetch+map when nothing
    // relevant changed. The guest computes a rolling hash of the marks, so
    // the IPC payload while idle is ~60 bytes instead of the full list.
    const probeCache = new Map<string, {key: string; entries: BarEntry[]}>();
    let canRestoreAny = false;
    const collect = async () => {
      if (document.hidden) {
        return;
      }
      canRestoreAny = false;
      const collected = await Promise.all(
        listWebviews().map(async (webview, position) => {
          try {
            // Phase 1 (cheap): re-arm mode, re-apply config, return a signature.
            const probeUnknown = await webview.executeJavaScript(
              `(() => {
                if (window.baAnnotatorSetEnabled) { window.baAnnotatorSetEnabled(true); }
                if (window.baAnnotationApi) {
                  window.baAnnotationApi.configure(${JSON.stringify(configRef.current)});
                  window.baAnnotationApi.setHidden(${hiddenRef.current ? 'true' : 'false'});
                  const items = window.baAnnotationApi.get();
                  let h = 5381;
                  const s = JSON.stringify(items);
                  for (let i = 0; i < s.length; i += 1) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
                  return {
                    sig: (h >>> 0).toString(16) + ':' + s.length,
                    url: window.location.href,
                    canRestore:
                      typeof window.baAnnotationApi.canRestore === 'function'
                        ? !!window.baAnnotationApi.canRestore()
                        : false,
                  };
                }
                return {sig: '0:0', url: '', canRestore: false};
              })()`,
              false
            );
            const probe = probeUnknown as {sig?: string; url?: string; canRestore?: boolean} | null;
            const sig = probe?.sig ?? '0:0';
            canRestoreAny = canRestoreAny || Boolean(probe?.canRestore);
            const webviewId = String(webview.getWebContentsId?.() ?? position);
            const deviceName = (() => {
              try {
                return (
                  webview.getAttribute('data-device-name') ||
                  webview.getTitle() ||
                  `Preview ${position + 1}`
                );
              } catch (error) {
                return `Preview ${position + 1}`;
              }
            })();
            // offsetWidth/offsetHeight = CSS pixels of the webview element.
            const viewport = `${webview.offsetWidth}x${webview.offsetHeight}`;
            const cacheKey = `${probe?.url ?? ''}|${viewport}|${sig}|${deviceName}`;
            const cached = probeCache.get(webviewId);
            if (cached && cached.key === cacheKey) {
              return cached.entries;
            }
            // Phase 2 (only on change): fetch the full list.
            const itemsUnknown = await webview.executeJavaScript(
              'window.baAnnotationApi ? window.baAnnotationApi.get() : []',
              false
            );
            const items: unknown = itemsUnknown;
            if (!Array.isArray(items)) {
              return [];
            }
            const entries = (items as BarEntry[]).map((item) => ({
              ...item,
              device: deviceName,
              url: probe?.url ?? '',
              viewport,
              webviewId,
            }));
            probeCache.set(webviewId, {key: cacheKey, entries});
            return entries;
          } catch (error) {
            return [];
          }
        })
      );
      if (!disposed) {
        const flat = collected.flat();
        setEntries((current) => {
          if (current.length === flat.length) {
            let same = true;
            for (let i = 0; i < flat.length; i += 1) {
              const a = current[i];
              const b = flat[i];
              if (
                a === b ||
                (a.device === b.device &&
                  a.url === b.url &&
                  a.index === b.index &&
                  a.feedback === b.feedback &&
                  a.selector === b.selector &&
                  a.text === b.text &&
                  a.viewport === b.viewport)
              ) {
                continue;
              }
              same = false;
              break;
            }
            if (same) {
              return current;
            }
          }
          return flat;
        });
        setCanRestore((prev) => (prev === canRestoreAny ? prev : canRestoreAny));
      }
    };
    const timer = setInterval(collect, 1500);
    collect();
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setPicking(false);
      setPickMode(false);
      setRegionMode(false);
      return undefined;
    }
    const pickingHandler = (pickingNow: boolean) => {
      setPicking(pickingNow);
    };
    const pickModeHandler = (mode: boolean) => {
      setPickMode(mode === true);
    };
    const regionModeHandler = (mode: boolean) => {
      setRegionMode(mode === true);
    };
    webViewPubSub.subscribe('ba-annotate-picking', pickingHandler);
    webViewPubSub.subscribe('ba-annotate-pick-mode', pickModeHandler);
    webViewPubSub.subscribe('ba-annotate-region-mode', regionModeHandler);
    return () => {
      webViewPubSub.unsubscribe('ba-annotate-picking', pickingHandler);
      webViewPubSub.unsubscribe('ba-annotate-pick-mode', pickModeHandler);
      webViewPubSub.unsubscribe('ba-annotate-region-mode', regionModeHandler);
    };
  }, [isOpen]);

  // Escape exits pick mode even when the host window has focus.
  useEffect(() => {
    if (!pickMode) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPickMode(false);
        listWebviews().forEach((webview) => {
          webview
            .executeJavaScript(
              'window.baAnnotatorSetPickMode && window.baAnnotatorSetPickMode(false)',
              false
            )
            .catch(() => undefined);
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickMode]);

  const toggleRegionMode = () => {
    const next = !regionMode;
    setRegionMode(next);
    if (next) {
      // Mutually exclusive with pick mode
      setPickMode(false);
      listWebviews().forEach((webview) => {
        webview
          .executeJavaScript(
            'window.baAnnotatorSetPickMode && window.baAnnotatorSetPickMode(false)',
            false
          )
          .catch(() => undefined);
      });
    }
    listWebviews().forEach((webview) => {
      webview
        .executeJavaScript(
          `window.baAnnotatorSetRegionMode && window.baAnnotatorSetRegionMode(${next ? 'true' : 'false'})`,
          false
        )
        .catch(() => undefined);
    });
  };

  const togglePickMode = () => {
    const next = !pickMode;
    setPickMode(next);
    if (next) {
      setRegionMode(false);
      listWebviews().forEach((webview) => {
        webview
          .executeJavaScript(
            'window.baAnnotatorSetRegionMode && window.baAnnotatorSetRegionMode(false)',
            false
          )
          .catch(() => undefined);
      });
    }
    listWebviews().forEach((webview) => {
      webview
        .executeJavaScript(
          `window.baAnnotatorSetPickMode && window.baAnnotatorSetPickMode(${next ? 'true' : 'false'})`,
          false
        )
        .catch(() => undefined);
    });
  };

  useEffect(() => {
    // In-guest toggles (Cmd/Ctrl+Shift+. or the guest badge) → mirror into the
    // host store so the bar and previews never fight over the mode.
    const handler = (active: boolean) => {
      dispatch(setAnnotatorOpen(active === true));
    };
    webViewPubSub.subscribe('ba-annotate-toggled', handler);
    return () => {
      webViewPubSub.unsubscribe('ba-annotate-toggled', handler);
    };
  }, [dispatch]);

  useEffect(() => {
    if (!isOpen) {
      setEntries([]);
      return undefined;
    }
    let disposed = false;
    let canRestoreAny = false;
    const collect = async () => {
      canRestoreAny = false;
      const collected = await Promise.all(
        listWebviews().map(async (webview, position) => {
          try {
            // One round trip per preview: re-arm the mode (the guest resets it
            // on reload), re-apply config/hidden (idempotent in the guest),
            // then read the marks.
            const polled: unknown = await webview.executeJavaScript(
              `(() => {
                if (window.baAnnotatorSetEnabled) { window.baAnnotatorSetEnabled(true); }
                if (window.baAnnotationApi) {
                  window.baAnnotationApi.configure(${JSON.stringify(configRef.current)});
                  window.baAnnotationApi.setHidden(${hiddenRef.current ? 'true' : 'false'});
                  return {
                    items: window.baAnnotationApi.get(),
                    canRestore:
                      typeof window.baAnnotationApi.canRestore === 'function'
                        ? window.baAnnotationApi.canRestore()
                        : false,
                  };
                }
                return {items: [], canRestore: false};
              })()`,
              false
            );
            const pack = polled as {items?: unknown; canRestore?: boolean} | null;
            const items: unknown = pack && Array.isArray(pack.items) ? pack.items : [];
            canRestoreAny = canRestoreAny || Boolean(pack?.canRestore);
            if (!Array.isArray(items)) {
              return [];
            }
            const device = (() => {
              try {
                const name = webview.getAttribute('data-device-name');
                return name || webview.getTitle() || `Preview ${position + 1}`;
              } catch (error) {
                return `Preview ${position + 1}`;
              }
            })();
            const url = (() => {
              try {
                return webview.getURL();
              } catch (error) {
                return '';
              }
            })();
            // offsetWidth/offsetHeight are layout pixels — the CSS zoom used
            // for previews must not shrink the reported viewport.
            const viewport = `${webview.offsetWidth}x${webview.offsetHeight}`;
            return (items as BarEntry[]).map((item) => ({
              ...item,
              device,
              url,
              viewport,
              webviewId: String(webview.getWebContentsId?.() ?? position),
            }));
          } catch (error) {
            return [];
          }
        })
      );
      if (!disposed) {
        const flat = collected.flat();
        setEntries((current) =>
          JSON.stringify(current) === JSON.stringify(flat) ? current : flat
        );
        setCanRestore((prev) => (prev === canRestoreAny ? prev : canRestoreAny));
      }
    };
    const timer = setInterval(collect, 1500);
    collect();
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [isOpen]);

  const onBarPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // Drag starts anywhere on the pill except actual controls.
    if ((event.target as HTMLElement).closest('button,select,input,textarea,a')) {
      return;
    }
    const bar = barRef.current;
    if (!bar) {
      return;
    }
    const rect = bar.getBoundingClientRect();
    dragOffsetRef.current = {dx: event.clientX - rect.left, dy: event.clientY - rect.top};
    setDragging(true);
    event.preventDefault();
  };
  const onDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const d = dragOffsetRef.current;
    if (!d) {
      return;
    }
    const width = barRef.current?.offsetWidth ?? 320;
    const height = barRef.current?.offsetHeight ?? 48;
    const x = Math.min(Math.max(event.clientX - d.dx, -width + 80), window.innerWidth - 60);
    const y = Math.min(
      Math.max(event.clientY - d.dy, 0),
      window.innerHeight - Math.min(height, 40)
    );
    setBarPos({x, y});
  };
  const onDragEnd = () => {
    if (!dragOffsetRef.current) {
      return;
    }
    dragOffsetRef.current = null;
    setDragging(false);
    try {
      if (barPosSavedRef.current) {
        window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(barPosSavedRef.current));
      }
    } catch {
      /* storage unavailable — position stays in memory */
    }
  };
  const resetBarPos = () => {
    setBarPos(null);
    try {
      window.localStorage.removeItem(POS_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  };

  const totalCount = useMemo(() => entries.length, [entries]);

  const updateConfig = (patch: Partial<BarConfig>) => {
    const next = {...config, ...patch};
    setConfig(next);
    try {
      window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      // localStorage unavailable — settings stay session-only.
    }
    // Re-apply before re-paint so the very next mark already uses new rules.
    listWebviews().forEach((webview) => {
      webview
        .executeJavaScript(
          `window.baAnnotationApi && window.baAnnotationApi.configure(${JSON.stringify(next)})`,
          false
        )
        .catch(() => undefined);
    });
  };

  const toggleHidden = () => {
    const next = !hidden;
    setHidden(next);
    listWebviews().forEach((webview) => {
      webview
        .executeJavaScript(
          `window.baAnnotationApi && window.baAnnotationApi.setHidden(${next})`,
          false
        )
        .catch(() => undefined);
    });
  };

  const removeEntry = (entry: BarEntry) => {
    const webview = listWebviews().find(
      (candidate) => String(candidate.getWebContentsId?.()) === entry.webviewId
    );
    webview
      ?.executeJavaScript(
        `window.baAnnotationApi && window.baAnnotationApi.remove(${entry.index})`,
        false
      )
      .catch(() => undefined);
    setEntries((current) => current.filter((candidate) => candidate !== entry));
  };

  const saveEdit = (entry: BarEntry) => {
    const webview = listWebviews().find(
      (candidate) => String(candidate.getWebContentsId?.()) === entry.webviewId
    );
    webview
      ?.executeJavaScript(
        `window.baAnnotationApi && window.baAnnotationApi.edit(${entry.index}, ${JSON.stringify(
          editDraft
        )})`,
        false
      )
      .catch(() => undefined);
    setEntries((current) =>
      current.map((candidate) =>
        candidate === entry ? {...candidate, feedback: editDraft} : candidate
      )
    );
    setEditingIndex(null);
  };

  const clearAll = () => {
    listWebviews().forEach((webview) => {
      webview
        .executeJavaScript('window.baAnnotationApi && window.baAnnotationApi.clear()', false)
        .catch(() => undefined);
    });
    setEntries([]);
  };

  const buildMarkdown = (): string => {
    // Page-supplied strings must never break the line format — newlines are
    // collapsed. Keep in sync with the MCP export.
    const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();
    const codeSafe = (value: string) => value.replace(/`/g, "'");
    const lines: string[] = ['Feedback:', ''];
    entries.forEach((entry) => {
      lines.push(
        `For ${entry.device}${entry.viewport ? ` (${entry.viewport})` : ''}${entry.url ? ` — ${entry.url}` : ''}`
      );
      lines.push(`### ${entry.index}. ${entry.tag} "${oneLine(entry.text)}"`);
      lines.push(`Selector: \`${codeSafe(entry.selector)}\``);
      if (entry.position) {
        lines.push(
          `Position: x=${entry.position.x} y=${entry.position.y} (${entry.position.width}x${entry.position.height})`
        );
      }
      if (entry.attributes && entry.attributes.length > 0) {
        lines.push(`Attributes: ${entry.attributes}`);
      }
      if (entry.html) {
        lines.push(`HTML: \`${codeSafe(entry.html)}\``);
      }
      if (entry.feedback.length > 0) {
        lines.push(`Feedback: ${oneLine(entry.feedback)}`);
      }
      if (entry.styles) {
        lines.push(`Styles: ${entry.styles}`);
      }
      lines.push('');
    });
    return lines.join('\n');
  };

  const buildAgentPrompt = () => {
    const items = entries.map(
      ({webviewId: _webviewId, device: _device, viewport: _viewport, ...rest}) => rest
    );
    return [
      'You are an agent fixing UI issues found in a responsive preview (Pokefix).',
      'Apply the fixes in the current repository (markup/styles/logic), then reply briefly:',
      'what you changed and what you could not verify. Work autonomously with the tools you have.',
      '',
      '## Annotations (markdown)',
      buildMarkdown(),
      '',
      '## Items (JSON)',
      '```json',
      JSON.stringify(items, null, 2),
      '```',
    ].join('\n');
  };

  const sendToAgent = () => {
    if (entries.length === 0) {
      return;
    }
    // The plane now hands the batch to the ACP chat panel (same warm agent,
    // same project folder) instead of spawning a one-off CLI subprocess.
    emitAgentChatSend(buildAgentPrompt());
    if (configRef.current.clearAfterSend) {
      clearAll();
    }
  };

  const copyMarkdown = async () => {
    const text = buildMarkdown();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      if (config.clearAfterCopy) {
        clearAll();
      }
    } catch (error) {
      // Clipboard denied — keep marks, the list panel is still a manual source.
    }
  };

  const turnOff = () => {
    setPickMode(false);
    setRegionMode(false);
    listWebviews().forEach((webview) => {
      webview
        .executeJavaScript(
          'window.baAnnotatorSetRegionMode && window.baAnnotatorSetRegionMode(false)',
          false
        )
        .catch(() => undefined);
    });
    listWebviews().forEach((webview) => {
      webview
        .executeJavaScript(
          'window.baAnnotatorSetPickMode && window.baAnnotatorSetPickMode(false)',
          false
        )
        .catch(() => undefined);
    });
    listWebviews().forEach((webview) => {
      webview
        .executeJavaScript(
          'window.baAnnotatorSetEnabled && window.baAnnotatorSetEnabled(false)',
          false
        )
        .catch(() => undefined);
    });
    dispatch(setAnnotatorOpen(false));
  };

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className={`pointer-events-none z-50 ${barPos ? 'fixed' : 'relative pt-1 pb-2'}`}
      style={barPos ? {left: barPos.x, top: barPos.y, width: 'max-content'} : undefined}
    >
      {dragging && (
        <div
          className="pointer-events-auto fixed inset-0 z-[60] cursor-grabbing"
          style={{touchAction: 'none'}}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
        />
      )}
      {(picking || pickMode || regionMode) && (
        <div className="pointer-events-none mx-auto mb-1.5 flex w-fit items-center gap-1.5 rounded-full bg-blue-500/95 px-3 py-1 text-[11px] font-semibold text-white shadow-lg">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
          {regionMode
            ? 'Region mode — drag a rectangle · Esc to exit'
            : pickMode
              ? 'Pick mode — click an element · Esc to exit'
              : 'Picking element — click to mark'}
        </div>
      )}
      {showTour && (
        <div className="pointer-events-auto relative mx-auto mb-1.5 w-fit rounded-full bg-[#111a31]/95 px-4 py-1.5 text-[11px] text-slate-300 shadow-lg ring-1 ring-white/10">
          Click the <kbd className="font-semibold text-white">◎</kbd> pick button (or hold{' '}
          <kbd className="font-semibold text-white">Option</kbd>), then click an element to mark it.
          Pokefix hands the list to your agent — configure it in{' '}
          <button
            type="button"
            onClick={() => {
              setShowSettings(true);
              setShowTour(false);
              window.localStorage.setItem('baAnnotatorOnboardingDismissed', '1');
            }}
            className="font-semibold text-emerald-300 hover:underline"
          >
            ⚙ settings
          </button>
          ).
          <button
            type="button"
            aria-label="Dismiss hint"
            onClick={() => {
              setShowTour(false);
              window.localStorage.setItem('baAnnotatorOnboardingDismissed', '1');
            }}
            className="absolute -top-2 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#1e2739] text-slate-400 hover:text-slate-200"
          >
            <BarGlyph name="x" fontSize={10} />
          </button>
        </div>
      )}
      <div
        ref={barRef}
        onPointerDown={onBarPointerDown}
        onDoubleClick={resetBarPos}
        title="Потяни за пустой край/ручку, чтобы переместить; двойной клик — вернуть вниз по центру"
        className={`pointer-events-auto w-fit max-w-[92vw] touch-none rounded-full bg-[#111a31]/95 px-4 py-2 shadow-[0_8px_28px_rgba(0,0,0,0.55)] select-none ${
          barPos ? '' : 'mx-auto'
        } ${
          picking || pickMode || regionMode ? 'ring-2 ring-blue-400/80' : 'ring-1 ring-white/10'
        } ${dragging ? 'cursor-grabbing' : ''}`}
      >
        <div className="flex items-center gap-3 text-slate-200">
          <span
            className="flex h-6 w-4 shrink-0 cursor-grab items-center justify-center text-slate-500"
            aria-hidden="true"
          >
            <BarGlyph name="grip" fontSize={14} />
          </span>
          <button
            type="button"
            title={pickMode ? 'Exit pick mode (Esc)' : 'Pick element to mark — no need to hold Alt'}
            aria-label={pickMode ? 'Exit pick mode' : 'Pick element to mark'}
            aria-pressed={pickMode}
            onClick={togglePickMode}
            className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
              pickMode
                ? 'bg-blue-500/25 text-blue-300 ring-1 ring-blue-400/70'
                : 'text-slate-100 hover:bg-white/10'
            }`}
          >
            <BarGlyph name="crosshair" fontSize={19} />
          </button>
          <button
            type="button"
            title={
              regionMode ? 'Exit region select (Esc)' : 'Select area — capture as image to chat'
            }
            aria-label={regionMode ? 'Exit region select' : 'Select area to attach'}
            aria-pressed={regionMode}
            onClick={toggleRegionMode}
            className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
              regionMode
                ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-400/70'
                : 'text-slate-100 hover:bg-white/10'
            }`}
          >
            <BarGlyph name="region" fontSize={19} />
          </button>
          <span className="-mx-1.5 h-5 w-px bg-white/15" aria-hidden="true" />
          <button
            type="button"
            title={hidden ? 'Show annotations' : 'Hide annotations'}
            aria-label={hidden ? 'Show annotations' : 'Hide annotations'}
            onClick={toggleHidden}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10"
          >
            <BarGlyph
              name={hidden ? 'eyeSlash' : 'eye'}
              fontSize={19}
              className={hidden ? 'opacity-40' : ''}
            />
          </button>
          <button
            type="button"
            title="Copy annotations as Markdown"
            aria-label="Copy annotations as Markdown"
            onClick={copyMarkdown}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10"
          >
            <BarGlyph
              name={copied ? 'check' : 'copy'}
              fontSize={19}
              className={copied ? 'text-emerald-400' : ''}
            />
          </button>
          <button
            type="button"
            title="Отправить аннотации агенту в чат"
            aria-label="Отправить аннотации агенту в чат"
            onClick={sendToAgent}
            disabled={entries.length === 0}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10 disabled:opacity-40"
          >
            <BarGlyph name="send" fontSize={19} />
          </button>
          <button
            type="button"
            title="Clear annotations"
            aria-label="Clear annotations"
            onClick={clearAll}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10"
          >
            <BarGlyph name="trash" fontSize={19} />
          </button>
          <button
            type="button"
            title={
              canRestore
                ? 'Вернуть метки, забранные агентом / очищенные'
                : 'Откат меток появится после того, как метки заберут/очистят'
            }
            aria-label="Вернуть метки, забранные агентом"
            disabled={!canRestore}
            onClick={() => {
              listWebviews().forEach((webview) => {
                webview
                  .executeJavaScript(
                    'window.baAnnotationApi && window.baAnnotationApi.restore && window.baAnnotationApi.restore()',
                    false
                  )
                  .catch(() => undefined);
              });
              setCanRestore(false);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-full text-amber-300 hover:bg-white/10 disabled:cursor-default disabled:text-slate-600 disabled:hover:bg-transparent"
          >
            <BarGlyph name="undo" fontSize={18} />
          </button>
          <button
            type="button"
            title="Show annotation list"
            aria-label="Show annotation list"
            onClick={() => setExpanded((value) => !value)}
            className="relative flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10"
          >
            <BarGlyph name="list" fontSize={19} />
            {totalCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-semibold text-[#0b1220]">
                {totalCount}
              </span>
            )}
          </button>
          <button
            type="button"
            title="Annotator settings"
            aria-label="Annotator settings"
            onClick={() => setShowSettings((value) => !value)}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10"
          >
            <BarGlyph name="gear" fontSize={19} />
          </button>
          <span className="mx-0.5 h-5 w-px bg-white/15" />
          <button
            type="button"
            title="Stop annotating"
            aria-label="Stop annotating"
            onClick={turnOff}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10"
          >
            <BarGlyph name="x" fontSize={19} />
          </button>
        </div>
      </div>
      {showSettings && (
        <div className="pointer-events-auto absolute right-1/2 bottom-full mb-2 w-[300px] translate-x-1/2 rounded-2xl bg-[#111a31]/97 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.6)] ring-1 ring-white/10">
          <p className="mb-2 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
            Identify element by
          </p>
          <div className="flex items-center justify-between py-1.5">
            <span className="text-xs text-slate-200">CSS classes</span>
            <input
              type="checkbox"
              checked={config.cssClasses}
              onChange={(event) => updateConfig({cssClasses: event.target.checked})}
            />
          </div>
          <p className="mt-3 mb-2 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
            Element data
          </p>
          <div className="flex items-center justify-between py-1.5">
            <span className="text-xs text-slate-200">Full element text</span>
            <input
              type="checkbox"
              checked={config.fullText}
              onChange={(event) => updateConfig({fullText: event.target.checked})}
            />
          </div>
          <div className="flex items-center justify-between py-1.5">
            <span className="text-xs text-slate-200">Computed styles</span>
            <input
              type="checkbox"
              checked={config.computedStyles}
              onChange={(event) => updateConfig({computedStyles: event.target.checked})}
            />
          </div>
          <p className="mt-3 mb-2 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
            Behavior
          </p>
          <div className="flex items-center justify-between py-1.5">
            <span className="text-xs text-slate-200">Clear after copy</span>
            <input
              type="checkbox"
              checked={config.clearAfterCopy}
              onChange={(event) => updateConfig({clearAfterCopy: event.target.checked})}
            />
          </div>
          <div className="flex items-center justify-between py-1.5">
            <span className="text-xs text-slate-200">Clear after sending to agent</span>
            <input
              type="checkbox"
              checked={config.clearAfterSend}
              onChange={(event) => updateConfig({clearAfterSend: event.target.checked})}
            />
          </div>
          <p className="mt-3 mb-2 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
            Agent
          </p>
          <p className="text-[10px] leading-snug text-slate-500">
            Агент живёт в чате (кнопка справа внизу). Папка проекта выбирается там же; самолётик
            отправляет метки в чат одним сообщением. Агент вычитывает их через MCP
            (get_annotations), они не пишутся в промпт дважды.
          </p>
        </div>
      )}
      {expanded && (
        <div className="pointer-events-auto absolute bottom-full left-1/2 mb-2 max-h-[46vh] w-[520px] -translate-x-1/2 overflow-y-auto rounded-2xl bg-[#111a31]/97 p-2 shadow-[0_12px_40px_rgba(0,0,0,0.6)] ring-1 ring-white/10">
          {entries.length === 0 && (
            <p className="px-3 py-4 text-center text-xs text-slate-400">
              No marks yet — hold Option and click an element in a preview.
            </p>
          )}
          {entries.map((entry) => (
            <div
              key={`${entry.webviewId}-${entry.index}`}
              className="group flex items-start gap-2 rounded-xl px-3 py-2 text-slate-200 hover:bg-white/5"
            >
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-500/90 text-[11px] font-semibold text-white">
                {entry.index}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs text-slate-400">
                  {entry.device} · {entry.tag} · {entry.selector}
                </p>
                <p className="mt-0.5 line-clamp-2 text-xs text-slate-100">
                  {entry.feedback || entry.text || '—'}
                </p>
                {editingIndex === `${entry.webviewId}-${entry.index}` && (
                  <textarea
                    value={editDraft}
                    onChange={(event) => setEditDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault();
                        saveEdit(entry);
                      }
                      if (event.key === 'Escape') {
                        setEditingIndex(null);
                      }
                    }}
                    rows={2}
                    placeholder="What about this element?"
                    className="mt-1.5 w-full resize-y rounded-md border border-white/15 bg-[#0b1220]/80 px-2 py-1.5 text-xs text-slate-100"
                  />
                )}
              </div>
              {editingIndex === `${entry.webviewId}-${entry.index}` ? (
                <button
                  type="button"
                  title="Save edit"
                  aria-label="Save edit"
                  onClick={() => saveEdit(entry)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-emerald-400"
                >
                  <BarGlyph name="check" fontSize={14} />
                </button>
              ) : (
                <button
                  type="button"
                  title="Edit feedback"
                  aria-label="Edit feedback"
                  onClick={() => {
                    setEditingIndex(`${entry.webviewId}-${entry.index}`);
                    setEditDraft(entry.feedback);
                  }}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-amber-300"
                >
                  <BarGlyph name="pencil" fontSize={14} />
                </button>
              )}
              <button
                type="button"
                title="Remove mark"
                aria-label="Remove mark"
                onClick={() => removeEntry(entry)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-red-400"
              >
                <BarGlyph name="trash" fontSize={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default AnnotatorBar;
