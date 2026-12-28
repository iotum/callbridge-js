import { EventEmitter } from 'events';

const PING = '_ping';
const PONG = '_pong';

const AUTH_PATH = '/auth';

/**
 * The type of a Single Sign-On token.
 * - `CallbridgeHost`: a Callbridge host SSO token (default).
 * - `MicrosoftEntra`: a Microsoft Entra ID token.
 * @category Options
 */
export type SsoTokenType = 'CallbridgeHost' | 'MicrosoftEntra';

const SSO_TOKEN_TYPES: readonly SsoTokenType[] = [
  'CallbridgeHost',
  'MicrosoftEntra',
];

/**
 * Widget options, common to every widget.
 *
 * @example
 * ```ts
 * const options: WidgetOptions = {
 *   domain: 'your-company.callbridge.com',
 *   sso: { token: 'sso-token', hostId: 12345 },
 *   container: '#widget',
 * };
 * ```
 * @category Options
 */
export type WidgetOptions = {
  /**
   * The container for the widget.
   * Supports attached or detached DOM element, document selector, or `window` (new tab).
   * If the element is detached, it will be set to invisible and attached to the main document.
   */
  container: Window | HTMLElement | string;
  /**
   * The Callbridge domain of the user.
   */
  domain: string;
  /**
   * Optional, Single Sign-On
   */
  sso?: {
    /**
     * Authorization token, required when `sso` is set.
     */
    token?: string;
    /**
     * Account number of the user. Required for `CallbridgeHost` and optional for `MicrosoftEntra`.
     */
    hostId?: number;
    /**
     * Optional type of the SSO token. Defaults to `CallbridgeHost`.
     */
    type?: SsoTokenType;
  };
  /**
   * Optional, options for `window.open` when `container` is `window`. @see [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/open).
   */
  target?: {
    /**
     * The window target name.
     */
    name?: string;
    /**
     * The window features.
     */
    features?: string;
    /**
     * Whether to close the popup when the meeting is over.
     */
    autoClose?: boolean;
    /**
     * Whether to wait (up to 1.5 sec) for the existing widget.
     * Requires a matching "window target name".
     */
    checkExisting?: boolean;
  };
};

type SearchParams = {
  redirect_url: string | null;
  [opt: string]: string | number | boolean | null | undefined;
};

const FramePermissionsPolicy = [
  'camera',
  'microphone',
  'autoplay',
  'fullscreen',
  'display-capture',
].join(';');

function createInstance(
  container: Window | HTMLElement,
  url: string,
  {
    target,
    features,
    attached,
  }: { target?: string; features?: string; attached: boolean },
) {
  if (container instanceof Window) {
    return container.open(url, target, features);
  }

  if (!attached) {
    // nothing will happen if the iframe is not attached to the document
    document.body.appendChild(container);
  }

  const instance = document.createElement('iframe');
  Object.assign(instance.style, {
    ...getStyles(attached),
    title: `widget-${Date.now()}`, // https://webhint.io/docs/user-guide/hints/hint-axe/text-alternatives/
    border: 'none',
    width: '100%',
    height: '100%',
  } as CSSStyleDeclaration);

  container.appendChild(
    Object.assign(instance, {
      allow: FramePermissionsPolicy,
      src: url,
    } as HTMLIFrameElement),
  );

  return instance;
}

function getStyles(visible: boolean) {
  return { display: visible ? 'block' : 'none' } as CSSStyleDeclaration;
}

function setParams(url: URL, params: SearchParams) {
  for (const opt of Object.keys(params)) {
    const val = params[opt];
    if (val !== undefined && val !== null) {
      url.searchParams.set(opt, String(val));
    }
  }

  if (url.pathname !== AUTH_PATH) {
    // Always enable events
    url.searchParams.set('events', 'true');
  }
}

/**
 * Events emitted by every widget.
 *
 * @example
 * ```ts
 * widget.on('widget.ERROR', (error) => console.error(error));
 * widget.on('widget.STORAGE_ACCESS_REQUIRED', ({ step }) => widget.toggle(true));
 * ```
 * @category Events
 */
export type WidgetEvents = {
  /** The widget is loaded and ready for messaging. May be emitted again after a storage access reload. */
  'widget.LOAD': void;
  /** The widget is unloading. */
  'widget.UNLOAD': void;
  /** The widget failed to load. */
  'widget.ERROR': string;
  /**
   * Third-party cookies are blocked (e.g. Safari) and the user must grant storage access.
   * Make the widget visible (see `toggle`) and remove any loading overlay so the user can interact with it.
   * Not an error: `widget.STORAGE_ACCESS_GRANTED` or `widget.STORAGE_ACCESS_DENIED` follows.
   */
  'widget.STORAGE_ACCESS_REQUIRED': {
    /**
     * `request`: the user must click the widget button.
     * `interaction`: the user must click through the pop up window (or allow pop ups).
     * `retry`: the pop up completed, the user must click the widget button again.
     */
    step: 'request' | 'interaction' | 'retry';
  };
  /**
   * Storage access is granted. Authentication continues; wait for `widget.LOAD` before using the widget.
   * It is safe to hide the widget again.
   */
  'widget.STORAGE_ACCESS_GRANTED': void;
  /** The user (or the browser) denied storage access. The widget cannot sign in. */
  'widget.STORAGE_ACCESS_DENIED': void;
};

/**
 * A map of event names to event payloads.
 * @category Events
 */
export type EventMap = Record<string, any>;
/**
 * An event name of the event map `T`.
 * @category Events
 */
export type EventKey<T extends EventMap> = string & keyof T;
/**
 * An event listener, called with the event payload.
 * @category Events
 */
export type Listener<T> = (params: T) => void;

interface WidgetEventEmitter<T extends EventMap> {
  on<K extends EventKey<T>>(eventName: K, listener: Listener<T[K]>): this;
  off<K extends EventKey<T>>(eventName: K, listener: Listener<T[K]>): this;
  once<K extends EventKey<T>>(eventName: K, listener: Listener<T[K]>): this;
  emit<K extends EventKey<T>>(eventName: K, data?: T[K]): boolean;
  removeAllListeners<K extends EventKey<T>>(eventName: K, data: T[K]): this;
}

/**
 * Base class of every Callbridge widget.
 *
 * Create a {@link Dashboard}, {@link Meeting} or {@link Livestream} instead of using this class directly.
 * The methods and {@link WidgetEvents} documented here are available on every widget.
 *
 * @example
 * ```ts
 * widget.on('widget.LOAD', () => console.log('loaded'));
 * widget.toggle(false); // hide the iframe
 * widget.unload(); // remove the iframe, or close the tab
 * ```
 * @typeParam T The events emitted by the widget.
 * @category Widgets
 */
export default class Widget<
  T extends EventMap | WidgetEvents,
> implements WidgetEventEmitter<T> {
  private emitter = new EventEmitter();

  private _attached = true;

  /** @internal */
  protected _container: Window | HTMLElement | null = null;
  /** @internal */
  protected _instance: Window | HTMLIFrameElement | null = null;
  /** @internal */
  protected _url: URL;
  /** @internal */
  protected _target?: string;
  /** @internal */
  protected _features?: string;
  /** @internal */
  protected _checkExisting = false;

  /** @internal */
  protected _ready = false;
  /** @internal */
  protected _error: Event | string | undefined;

  /**
   * @param options Widget options.
   * @param autoLoad Whether to load the widget immediately. Used by subclasses.
   * @throws {Error}
   *   - "Unable to locate the container element" when `container` cannot be found.
   *   - "Missing SSO parameters" when `sso` is set without `token`, or a Callbridge host token has no `hostId`.
   *   - "Invalid SSO token type" when `sso.type` is not a valid {@link SsoTokenType}.
   */
  constructor(
    {
      container,
      domain,
      sso,
      target: { name, features, checkExisting } = {},
    }: WidgetOptions,
    autoLoad = false,
  ) {
    if (container) {
      if (typeof container === 'string') {
        this._container = document.querySelector(container) as HTMLElement;
      } else {
        this._container = container;
        if (container instanceof HTMLElement) {
          this._attached = document.body.contains(container);
        }
      }
    }

    if (!this._container) {
      throw new Error('Unable to locate the container element');
    }

    this._url = new URL(`https://${domain}`);
    if (sso) {
      const { hostId, token, type = 'CallbridgeHost' } = sso;
      if (!token || (type === 'CallbridgeHost' && !hostId)) {
        throw new Error('Missing SSO parameters');
      }
      if (!SSO_TOKEN_TYPES.includes(type)) {
        throw new Error(`Invalid SSO token type: ${type}`);
      }

      this._url.pathname = AUTH_PATH;
      if (hostId) {
        this._url.searchParams.set('host_id', String(hostId));
      }
      this._url.searchParams.set('login_token_public_key', token);
      this._url.searchParams.set('sso_type', type);
    }

    window.addEventListener('message', this._processEvent);
    if (this._container === window) {
      window.addEventListener('beforeunload', this._beforeUnload);
    }

    this._target = name;
    this._features = features;
    this._checkExisting = Boolean(name && checkExisting);

    if (autoLoad) {
      this._load({ redirect_url: '/page_to_see' });
    }
  }

  /**
   * Unloads the widget by removing the iframe or close the tab/window.
   *
   * Call this when the host page or component is torn down (e.g. in a React effect cleanup).
   * The widget instance cannot be reused afterwards; create a new one instead.
   */
  unload() {
    // prevent initialization if unload happens too quickly (e.g. React StrictMode in dev)
    this._container = null;

    window.removeEventListener('message', this._processEvent);
    window.removeEventListener('beforeunload', this._beforeUnload);
    if (this._instance) {
      if (this._instance instanceof Element) {
        if (!this._attached && this._instance.style.display === 'none') {
          // detach from DOM
          this._instance.parentElement?.remove();
        }
        this._instance.remove();
      } else {
        this._instance.close();
      }
      this._instance = null;
    }
    this._ready = false;
  }

  /**
   * Toggles the visibility of the widget on the page.
   *
   * Not available for pop-up.
   *
   * @param visible whether the widget should be visible
   */
  toggle(visible: boolean) {
    if (this._instance instanceof HTMLElement) {
      Object.assign(this._instance.style, getStyles(visible));
    }
  }

  /**
   * Whether the widget is ready.
   */
  get isReady() {
    return this._ready;
  }

  /**
   * The widget instance.
   */
  get instance() {
    return this._instance;
  }

  /**
   * The Window or WindowProxy instance of the widget.
   */
  get wnd() {
    if (this._instance) {
      return this._instance instanceof Element
        ? this._instance.contentWindow
        : this._instance;
    }
    return null;
  }

  /**
   * Adds the `listener` function to the end of the listeners array for the event named `eventName`.
   *
   * @example
   * ```ts
   * widget.on('widget.ERROR', (error) => console.error(error));
   * ```
   */
  on<K extends EventKey<T>>(eventName: K, listener: Listener<T[K]>): this {
    this.emitter.on(eventName, listener);
    return this;
  }

  /**
   * Removes the specified `listener` from the listener array for the event named `eventName`.
   */
  off<K extends EventKey<T>>(eventName: K, listener: Listener<T[K]>): this {
    this.emitter.off(eventName, listener);
    return this;
  }

  /**
   * Adds a one-time `listener` function for the event named `eventName`.
   * The next time `eventName` is triggered, this listener is removed and then invoked.
   */
  once<K extends EventKey<T>>(eventName: K, listener: Listener<T[K]>): this {
    this.emitter.once(eventName, listener);
    return this;
  }

  /**
   * Synchronously calls each of the listeners registered for the event named `eventName`,
   * in the order they were registered, passing the supplied arguments to each.
   * Returns true if the event had listeners, false otherwise.
   */
  emit<K extends EventKey<T>>(eventName: K, data?: T[K]): boolean {
    return this.emitter.emit(eventName, data);
  }

  /**
   * Removes all listeners, or those of the specified `eventName`.
   *
   * It is bad practice to remove listeners added elsewhere in the code,
   * particularly when the instance was created by some other component or module.
   */
  removeAllListeners(event?: string): this {
    this.emitter.removeAllListeners(event);
    return this;
  }

  /** @internal */
  protected _load = async (params: SearchParams) => {
    if (!this._container || this._instance) {
      return;
    }

    if (typeof params.redirect_url === 'string') {
      // update params against redirect_url (instead of the iframe url)
      const redirectUrl = new URL(params.redirect_url, this._url);
      setParams(redirectUrl, {
        ...params,
        redirect_url: null,
      });

      const isSSO = this._url.pathname === AUTH_PATH;
      if (isSSO) {
        setParams(this._url, {
          // Do not persist the session under iframe
          remember_me: this._container === window ? '1' : '0',
          redirect_url: `${redirectUrl.pathname}${redirectUrl.search}${redirectUrl.hash}`,
        });
      } else {
        this._url = redirectUrl;
      }
    } else {
      setParams(this._url, params);
    }

    if (this._checkExisting) {
      await new Promise((resolve) => {
        this.once('widget.LOAD', resolve);
        // existing widget pings every 1000ms
        setTimeout(resolve, 1500);
        // broadcast a poke to all dangling widgets
        if ('BroadcastChannel' in self) {
          const channel = new BroadcastChannel('widget-channel');
          channel.postMessage(PING);
          channel.close();
        }
      });

      if (this._instance) {
        // existing widget will emit READY event after the PONG
        this._send('widget', PONG);
        return;
      }
    }

    if (!this._container) {
      // in case unload has been called during the above promise
      return;
    }

    this._instance = createInstance(this._container, this._url.href, {
      target: this._target,
      features: this._features,
      attached: this._attached,
    });

    try {
      this._instance!.onerror = (ev) => {
        this._error = ev;
        this.emit('widget.ERROR', ev instanceof Error ? ev.message : ev);
      };
    } catch (ex) {
      console.warn(ex);
      this.emit('widget.ERROR', 'Unable to open');
    }
  };

  /** @internal */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected _beforeUnload = (ev: BeforeUnloadEvent) => {
    if (this.wnd && !this.wnd.closed) {
      this._send('widget', PING, { name: this._target });
    }
  };

  /** @internal */
  protected _processEvent = ({ data, source }: MessageEvent) => {
    if (!this._instance && data) {
      const { type, event, name } = data;
      if (type === 'widget' && event === PING && name === this._target) {
        this._instance = source as Window;
        this._ready = true;
        this.emit('widget.LOAD');
        return;
      }
    }

    if (source === this.wnd) {
      const { type, event, ...extra } = data;
      if (type && event) {
        switch (event) {
          case 'READY':
            // the bi-di messaging channel is ready
            this._ready = true;
            this.emit('widget.LOAD');
            break;

          case 'UNLOAD':
            this.unload();
            this.emit('widget.UNLOAD');
            break;

          case PING:
            return;

          default:
            break;
        }
        this.emit(`${type}.${event}` as any, extra);
      }
    }
  };

  /** @internal */
  protected _send = (type: string, action: string, data: Object = {}) => {
    this.wnd?.postMessage(
      {
        type,
        action,
        ...data,
      },
      '*',
    );
  };
}
