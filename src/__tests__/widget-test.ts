import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
  type MockInstance,
} from 'vitest';

import Widget from '../widget';

describe('widget', () => {
  const domain = 'test.callbridge';

  let nodeSpy: MockInstance;
  let mockWindow: Window;
  let popupWindow: Window;
  let container: HTMLElement;
  let widget: Widget<{}>;

  const processEvent = (type: string, event: any) => {
    (mockWindow.addEventListener as Mock).mock.calls.find(
      (call) => call[0] === type,
    )![1](event);
  };

  beforeEach(() => {
    popupWindow = Object.assign(Object.create(Window.prototype), {
      close: vi.fn(() => popupWindow),
      postMessage: vi.fn(),
      closed: false,
    });

    // jsdom's `window.window` is not configurable, so stub the real window's methods.
    mockWindow = window;
    vi.spyOn(window, 'open').mockReturnValue(popupWindow);
    vi.spyOn(window, 'addEventListener').mockImplementation(() => {});
    vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});

    nodeSpy = vi.spyOn(document.body, 'appendChild');
  });

  afterEach(() => {
    widget?.unload();
    vi.restoreAllMocks();
  });

  describe('constructor', () => {
    it('throws Error without a container', () => {
      expect(() => new Widget({ domain } as any)).toThrow();
    });

    describe('supports document selector', () => {
      beforeEach(() => {
        container = document.body.appendChild(
          Object.assign(document.createElement('div'), { className: 'c' }),
        );
        widget = new Widget({ container: '.c', domain }, true);
      });

      it('creates iframe', () => {
        expect(container.childElementCount).toBe(1);
        expect(container.firstElementChild?.tagName).toBe('IFRAME');
        expect(container.firstElementChild?.getAttribute('src')).toBe(
          `https://${domain}/page_to_see?events=true`,
        );
      });

      it('does not listen to beforeunload', () => {
        expect(mockWindow.addEventListener).not.toHaveBeenCalledWith(
          'beforeunload',
          expect.anything(),
        );
      });
    });

    describe('supports window', () => {
      describe('single page app', () => {
        beforeEach(() => {
          widget = new Widget(
            {
              container: window,
              domain,
              target: { name: 'new-tab' },
            },
            true,
          );
        });

        it('opens in popup', () => {
          expect(mockWindow.open).toHaveBeenCalledWith(
            `https://${domain}/page_to_see?events=true`,
            'new-tab',
            undefined,
          );
        });

        it('listens to beforeunload', () => {
          expect(mockWindow.addEventListener).toHaveBeenCalledWith(
            'beforeunload',
            expect.anything(),
          );
        });
      });

      describe('re-attach popup widget', () => {
        let broadcast: BroadcastChannel;

        beforeEach(() => {
          vi.useFakeTimers();

          broadcast = {
            postMessage: vi.fn(),
            close: vi.fn(),
          } as any;
          // Must be a `function` (not an arrow) so the mock can be called with `new`.
          self.BroadcastChannel = vi.fn(function () {
            return broadcast;
          }) as any;

          widget = new Widget(
            {
              container: window,
              domain,
              target: { name: 'new-tab', checkExisting: true },
            },
            true,
          );
        });

        it('waits for any existing widget', () => {
          expect(mockWindow.open).not.toHaveBeenCalled();
        });

        it('broadcasts a poke', () => {
          expect(BroadcastChannel).toHaveBeenCalledWith('widget-channel');
          expect(broadcast.postMessage).toHaveBeenCalledWith('_ping');
        });

        describe('found', () => {
          beforeEach(() => {
            processEvent('message', {
              data: { type: 'widget', event: '_ping', name: 'new-tab' },
              source: popupWindow,
            });
          });

          it('replies to the widget', () => {
            expect(widget.wnd?.postMessage).toHaveBeenCalledWith(
              {
                type: 'widget',
                action: '_pong',
              },
              '*',
            );
          });

          it('does not open a new window', () => {
            expect(mockWindow.open).not.toHaveBeenCalled();
          });
        });

        describe('after waiting', () => {
          beforeEach(() => {
            vi.runOnlyPendingTimers();
          });

          it('opens a new one if no existing widget', () => {
            expect(mockWindow.open).toHaveBeenCalled();
          });

          it('demands that widget pingback when host app unloads', () => {
            processEvent('beforeunload', {});
            expect(widget.wnd?.postMessage).toHaveBeenCalledWith(
              {
                type: 'widget',
                action: '_ping',
                name: 'new-tab',
              },
              '*',
            );
          });
        });
      });
    });

    describe('attached HTMLElement container', () => {
      beforeEach(() => {
        container = document.body.appendChild(document.createElement('div'));
        container.remove = vi.fn();

        nodeSpy.mockClear();
        widget = new Widget({ container, domain }, true);
        widget.emit = vi.fn();
      });

      describe('load/unload', () => {
        beforeEach(() => {
          processEvent('message', {
            data: { type: 'svc', event: 'READY' },
            source: (container.firstElementChild as HTMLIFrameElement)
              .contentWindow,
          });
        });

        it('does not remove the container from DOM when unloads, even if the widget is hidden', () => {
          widget.toggle(false);
          widget.unload();
          expect(container.remove).not.toHaveBeenCalled();
        });
      });
    });

    describe('detached HTMLElement container', () => {
      beforeEach(() => {
        container = document.createElement('div');
        container.remove = vi.fn();

        nodeSpy.mockClear();
        widget = new Widget({ container, domain }, true);
        widget.emit = vi.fn();
      });

      it('supports it', () => {
        expect(container.childElementCount).toBe(1);
        expect(container.firstElementChild?.tagName).toBe('IFRAME');
        expect(container.firstElementChild?.getAttribute('src')).toBe(
          `https://${domain}/page_to_see?events=true`,
        );
      });

      it('handles events', () => {
        expect(mockWindow.addEventListener).toHaveBeenCalledTimes(1);
        expect(mockWindow.addEventListener).toHaveBeenCalledWith(
          'message',
          expect.anything(),
        );
      });

      it('waits for the ready event', () => {
        expect(widget.isReady).toBeFalsy();
        expect(widget.emit).not.toHaveBeenCalledWith('widget.LOAD');
      });

      it('attaches the container to DOM', () => {
        expect(nodeSpy).toHaveBeenCalledWith(container);
      });

      it('toggles visibility', () => {
        expect(
          (container.firstElementChild as HTMLIFrameElement).style.display,
        ).toBe('none');
        widget.toggle(true);
        expect(
          (container.firstElementChild as HTMLIFrameElement).style.display,
        ).toBe('block');
      });

      it('does not listen to beforeunload', () => {
        expect(mockWindow.addEventListener).not.toHaveBeenCalledWith(
          'beforeunload',
          expect.anything(),
        );
      });

      describe('load/unload', () => {
        beforeEach(() => {
          processEvent('message', {
            data: { type: 'svc', event: 'READY' },
            source: (container.firstElementChild as HTMLIFrameElement)
              .contentWindow,
          });
        });

        it('loads correctly', () => {
          expect(widget.isReady).toBeTruthy();
        });

        it('emits "widget.LOAD" event', () => {
          expect(widget.emit).toHaveBeenCalledWith('widget.LOAD');
        });

        it('unloads correctly', () => {
          widget.unload();
          expect(mockWindow.removeEventListener).toHaveBeenCalledWith(
            'message',
            expect.anything(),
          );
          expect(widget.instance).toBeNull();
          expect(widget.isReady).toBeFalsy();
          expect(widget.emit).not.toHaveBeenCalledWith('widget.UNLOAD');
        });

        it('emits "widget.UNLOAD" event when the widget unloads', () => {
          processEvent('message', {
            data: { type: 'svc', event: 'UNLOAD' },
            source: (container.firstElementChild as HTMLIFrameElement)
              .contentWindow,
          });
          expect(widget.emit).toHaveBeenCalledWith('widget.UNLOAD');
        });

        it('removes the container from DOM when unloads', () => {
          widget.unload();
          expect(container.remove).toHaveBeenCalled();
        });

        it('does not remove the container from DOM when unloads, if the widget has been made visible', () => {
          widget.toggle(true);
          widget.unload();
          expect(container.remove).not.toHaveBeenCalled();
        });
      });
    });
  });

  describe('sso', () => {
    beforeEach(() => {
      container = document.createElement('div');
      widget = new Widget(
        {
          container,
          domain,
          sso: {
            token: 'token',
            hostId: 42,
          },
        },
        true,
      );
    });

    it('loads "/auth"', () => {
      const { host, pathname, searchParams } = new URL(
        container.firstElementChild?.getAttribute('src')!,
      );
      expect(host).toBe(domain);
      expect(pathname).toBe('/auth');

      expect(searchParams.get('events')).toBeNull();
      expect(searchParams.get('host_id')).toBe(String(42));
      expect(searchParams.get('login_token_public_key')).toBe('token');
      expect(searchParams.get('sso_type')).toBe('CallbridgeHost');
      expect(searchParams.get('redirect_url')).toBe('/page_to_see?events=true');
    });

    it('sets "sso_type" for an explicit "CallbridgeHost" token', () => {
      container = document.createElement('div');
      new Widget(
        {
          container,
          domain,
          sso: { token: 'token', hostId: 42, type: 'CallbridgeHost' },
        },
        true,
      );
      const { searchParams } = new URL(
        container.firstElementChild?.getAttribute('src')!,
      );
      expect(searchParams.get('sso_type')).toBe('CallbridgeHost');
    });

    it('loads a "MicrosoftEntra" token without a host ID', () => {
      container = document.createElement('div');
      new Widget(
        {
          container,
          domain,
          sso: { token: 'entra-token', type: 'MicrosoftEntra' },
        },
        true,
      );
      const { pathname, searchParams } = new URL(
        container.firstElementChild?.getAttribute('src')!,
      );
      expect(pathname).toBe('/auth');
      expect(searchParams.has('host_id')).toBe(false);
      expect(searchParams.get('login_token_public_key')).toBe('entra-token');
      expect(searchParams.get('sso_type')).toBe('MicrosoftEntra');
    });

    it.each([
      { token: 'token' },
      { token: 'token', type: 'CallbridgeHost' as const },
      { type: 'MicrosoftEntra' as const },
    ])('throws for missing parameters in %o', (sso) => {
      expect(
        () =>
          new Widget({
            container: document.createElement('div'),
            domain,
            sso,
          }),
      ).toThrow('Missing SSO parameters');
    });

    it('throws for an invalid token type', () => {
      expect(
        () =>
          new Widget({
            container: document.createElement('div'),
            domain,
            sso: { token: 'token', hostId: 42, type: 'Bogus' as any },
          }),
      ).toThrow('Invalid SSO token type: Bogus');
    });
  });
});
