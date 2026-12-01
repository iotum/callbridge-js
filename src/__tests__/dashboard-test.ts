import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';

import Dashboard, { LayoutOption, Service } from '../dashboard';

const createElement = document.createElement.bind(document);

let myPostMessage: Mock;
let mockWindow: { postMessage: Mock };
const mockIFrame = Object.defineProperty(
  document.createElement('iframe'),
  'contentWindow',
  {
    get() {
      return mockWindow;
    },
    configurable: false,
  },
);

describe('dashboard', () => {
  const domain = 'test.callbridge';
  const service = Service.Drive;

  let container: HTMLElement;
  let dashboard: Dashboard;

  beforeEach(() => {
    container = createElement('div');

    myPostMessage = vi.fn();
    mockWindow = { postMessage: myPostMessage };

    vi.spyOn(document, 'createElement').mockImplementation((tag) =>
      tag === 'iframe' ? mockIFrame : createElement(tag),
    );
  });

  afterEach(() => {
    dashboard?.unload();
  });

  it('loads default page', () => {
    dashboard = new Dashboard({ container, domain });
    expect(container.firstElementChild?.getAttribute('src')).toBe(
      `https://${domain}/conf/loading?events=true`,
    );

    dashboard.emit('dashboard.READY');
    expect(dashboard.wnd?.postMessage).not.toHaveBeenCalled();
  });

  it('loads requested page', () => {
    dashboard = new Dashboard({ container, domain }, service);

    const { host, pathname, searchParams } = new URL(
      container.firstElementChild?.getAttribute('src')!,
    );

    expect(host).toBe(domain);
    expect(pathname).toBe(`/conf/loading`);
    expect(searchParams.get('events')).toBe('true');

    dashboard.emit('dashboard.READY');
    expect(dashboard.wnd?.postMessage).toHaveBeenCalledWith(
      {
        type: 'dashboard',
        action: 'load',
        service,
      },
      '*',
    );
  });

  it('loads the Calls service', () => {
    dashboard = new Dashboard({ container, domain }, Service.Calls);

    dashboard.emit('dashboard.READY');
    expect(dashboard.wnd?.postMessage).toHaveBeenCalledWith(
      {
        type: 'dashboard',
        action: 'load',
        service: Service.Calls,
      },
      '*',
    );
  });

  it('loads the entire dashboard', () => {
    dashboard = new Dashboard({ container, domain }, Service.All);

    dashboard.emit('dashboard.READY');
    expect(dashboard.wnd?.postMessage).toHaveBeenCalledWith(
      {
        type: 'dashboard',
        action: 'load',
        service: Service.All,
      },
      '*',
    );
  });

  it('loads a specific path with options', () => {
    dashboard = new Dashboard({ container, domain }, service);

    dashboard.load(service, {
      pathname: '/path',
      layout: LayoutOption.main,
      hiddenElements: [1, 2, 3, 4],
      invitedContacts: [11, 22],
      invitedHosts: [33, 44],
    });

    expect(dashboard.wnd?.postMessage).toHaveBeenCalledWith(
      {
        type: 'dashboard',
        action: 'load',
        service,
        pathname: '/path',
        layout: 'main',
        hiddenElements: [1, 2, 3, 4],
        invitedContacts: [11, 22],
        invitedHosts: [33, 44],
      },
      '*',
    );
  });

  it('supports sso', () => {
    dashboard = new Dashboard(
      { container, domain, sso: { hostId: 42, token: 'token' } },
      service,
    );

    const { host, pathname, searchParams } = new URL(
      container.firstElementChild?.getAttribute('src')!,
    );

    expect(host).toBe(domain);
    expect(pathname).toBe('/auth');
    expect(searchParams.get('events')).toBeNull();

    const redirectUrl = searchParams.get('redirect_url');
    expect(redirectUrl).toBe(`/conf/loading?events=true`);
  });

  it.each(['answerCall', 'declineCall'] as const)(
    'sends %s with only the original UUID to the configured origin',
    (action) => {
      dashboard = new Dashboard({ container, domain }, Service.Calls);
      dashboard[action]('call-uuid');
      expect(myPostMessage).toHaveBeenCalledExactlyOnceWith(
        { type: 'dashboard', action, call_uuid: 'call-uuid' },
        `https://${domain}`,
      );
    },
  );

  it('sends the Teams SSO token only in the link command', () => {
    dashboard = new Dashboard({ container, domain });
    const onResult = vi.fn();
    dashboard.on('dashboard.TEAMS_PRESENCE_LINK', onResult);
    dashboard.linkTeamsPresence('teams-sso-token');
    expect(myPostMessage).toHaveBeenCalledExactlyOnceWith(
      {
        type: 'dashboard',
        action: 'linkTeamsPresence',
        ssoToken: 'teams-sso-token',
      },
      `https://${domain}`,
    );
    expect(onResult).not.toHaveBeenCalled();
    expect(container.firstElementChild?.getAttribute('src')).not.toContain(
      'teams-sso-token',
    );
  });

  it('sends a credential-free disconnect command', () => {
    dashboard = new Dashboard({ container, domain });
    dashboard.disconnectTeamsPresence();
    expect(myPostMessage).toHaveBeenCalledExactlyOnceWith(
      { type: 'dashboard', action: 'disconnectTeamsPresence' },
      `https://${domain}`,
    );
  });

  it('types notifications and presence results and preserves source checks', () => {
    dashboard = new Dashboard({ container, domain });
    const onNotification = vi.fn();
    const onLink = vi.fn();
    const onDisconnect = vi.fn();
    dashboard.on('dashboard.NOTIFICATION', ({ payload }) =>
      onNotification(payload),
    );
    dashboard.on('dashboard.TEAMS_PRESENCE_LINK', ({ ok, error }) =>
      onLink(ok, error),
    );
    dashboard.on('dashboard.TEAMS_PRESENCE_DISCONNECT', ({ ok, error }) =>
      onDisconnect(ok, error),
    );

    const deliver = (event: string, extra: object, source = dashboard.wnd) => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source,
          origin: `https://${domain}`,
          data: { type: 'dashboard', event, ...extra },
        }),
      );
    };
    const payload = JSON.stringify({
      type: 'incoming_phone_call',
      call_uuid: 'uuid',
      proxy: 'trusted-proxy',
    });
    deliver('NOTIFICATION', { payload }, window);
    deliver('TEAMS_PRESENCE_LINK', { ok: true }, window);
    deliver('TEAMS_PRESENCE_DISCONNECT', { ok: true }, window);
    expect(onNotification).not.toHaveBeenCalled();
    expect(onLink).not.toHaveBeenCalled();
    expect(onDisconnect).not.toHaveBeenCalled();

    deliver('NOTIFICATION', { payload });
    deliver('TEAMS_PRESENCE_LINK', { ok: false, error: 'consent_required' });
    deliver('TEAMS_PRESENCE_DISCONNECT', { ok: true });
    expect(onNotification).toHaveBeenCalledExactlyOnceWith(payload);
    expect(onLink).toHaveBeenCalledExactlyOnceWith(false, 'consent_required');
    expect(onDisconnect).toHaveBeenCalledExactlyOnceWith(true, undefined);
  });

  it('can navigate the history', () => {
    dashboard = new Dashboard({ container, domain }, service);

    dashboard.go(-2);

    expect(dashboard.wnd?.postMessage).toHaveBeenCalledWith(
      {
        type: 'dashboard',
        action: 'go',
        delta: -2,
      },
      '*',
    );
  });

  it('can set hidden elements', () => {
    dashboard = new Dashboard({ container, domain }, service);

    dashboard.setHiddenElements([1, 2, 3, 4]);

    expect(dashboard.wnd?.postMessage).toHaveBeenCalledWith(
      {
        type: 'dashboard',
        action: 'setHiddenElements',
        ids: [1, 2, 3, 4],
      },
      '*',
    );
  });

  it('can enable the chat bot', () => {
    dashboard = new Dashboard({ container, domain }, service);

    dashboard.load(Service.Team, { bot: true });

    expect(dashboard.wnd?.postMessage).toHaveBeenCalledWith(
      { type: 'dashboard', action: 'load', service: Service.Team, bot: true },
      '*',
    );
  });

  it('can reply to a bot message', () => {
    dashboard = new Dashboard({ container, domain }, service);

    dashboard.replyToBotMessage('1-2-3', 'It is **noon**');

    expect(dashboard.wnd?.postMessage).toHaveBeenCalledWith(
      {
        type: 'dashboard',
        action: 'botMessage',
        id: '1-2-3',
        content: 'It is **noon**',
      },
      '*',
    );
  });

  it('types the bot events', () => {
    dashboard = new Dashboard({ container, domain }, service);
    const onMessage = vi.fn();
    const onRejected = vi.fn();
    dashboard.on('dashboard.BOT_MESSAGE', ({ id, message, room_id }) =>
      onMessage(id, message, room_id),
    );
    dashboard.on('dashboard.BOT_MESSAGE_REJECTED', ({ id, reason }) =>
      onRejected(id, reason),
    );

    dashboard.emit('dashboard.BOT_MESSAGE', {
      id: '1',
      message: '/time',
      room_id: 7,
    });
    dashboard.emit('dashboard.BOT_MESSAGE_REJECTED', {
      id: '1',
      reason: 'OLD MESSAGE',
    });

    expect(onMessage).toHaveBeenCalledWith('1', '/time', 7);
    expect(onRejected).toHaveBeenCalledWith('1', 'OLD MESSAGE');
  });

  describe('search', () => {
    it('throws "not implemented" unless search service', () => {
      dashboard = new Dashboard({ container, domain }, service);
      expect(() => dashboard.search('query')).toThrow('Not implemented');
      expect(dashboard.wnd?.postMessage).not.toHaveBeenCalled();
    });

    it('throws if empty query', () => {
      dashboard = new Dashboard({ container, domain }, Service.Search);
      expect(() => dashboard.search('')).toThrow('Nothing to search');
      expect(dashboard.wnd?.postMessage).not.toHaveBeenCalled();
    });

    it('can use options', () => {
      dashboard = new Dashboard({ container, domain }, Service.Search);
      dashboard.search('query', { page: 42, order: 'relevance' });
      expect(dashboard.wnd?.postMessage).toHaveBeenCalledWith(
        {
          type: 'dashboard',
          action: 'search',
          contentType: 'event',
          query: 'query',
          page: 42,
          order: 'relevance',
        },
        '*',
      );
    });
  });
});
