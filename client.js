window.__ModuleLoader__.load({
  id: '@local/tg-line-status',
  factory(require) {
    var module = { exports: {} }
    var exports = module.exports

    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    /** Locale namespace of this bundle; every visible string lives here. */
    const NS = 'tgLineStatus'
    const STYLE_ID = 'dsh-tg-line-status-style'
    const POLL_MS = 20_000
    const ENDPOINT = '/dsh-tg/status'

    /** Выше этого Bot API считаем линию «медленной»: жёлтый, а не зелёный. */
    const SLOW_MS = 4000

    const MESSAGES = {
      ru: {
        'line.on': 'ТГ линия',
        'line.on.title': 'Telegram-линия жива: бот {bot}, {latency} мс',
        'line.warn.title': 'Telegram-линия отвечает медленно: бот {bot}, {latency} мс',
        'line.flap.title': 'Telegram-линия: одна проверка не прошла ({reason}), жду следующую',
        'line.off': 'ТГ линия',
        'line.off.title': 'Telegram-линия недоступна: {reason}',
        'line.pending': 'ТГ линия',
        'line.pending.title': 'Проверяю Telegram-линию…',
        'details': 'Бот: {bot}\nЛатентность Bot API: {latency} мс\nЧатов в мосте: {chats}\nСмещение обновлений: {offset}\nПроверено: {checked}',
        'bot.unknown': 'неизвестно',
        'reason.unknown': 'нет ответа',
        'unit.ms': 'мс',
      },
      en: {
        'line.on': 'TG line',
        'line.on.title': 'Telegram line is up: bot {bot}, {latency} ms',
        'line.warn.title': 'Telegram line is slow: bot {bot}, {latency} ms',
        'line.flap.title': 'Telegram line: one probe failed ({reason}), waiting for the next one',
        'line.off': 'TG line',
        'line.off.title': 'Telegram line is unreachable: {reason}',
        'line.pending': 'TG line',
        'line.pending.title': 'Checking the Telegram line…',
        'details': 'Bot: {bot}\nBot API latency: {latency} ms\nBridge chats: {chats}\nUpdate offset: {offset}\nChecked: {checked}',
        'bot.unknown': 'unknown',
        'reason.unknown': 'no answer',
        'unit.ms': 'ms',
      },
    }

    const CSS = `
.dstls-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
}
.dstls-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 4px 8px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.25));
  border-radius: var(--dsw-radius-sm, 6px);
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit;
  font-size: 12px;
  line-height: 16px;
  cursor: default;
  white-space: nowrap;
  overflow: hidden;
}
.dstls-pill--wide {
  justify-content: flex-start;
  width: 100%;
}
.dstls-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-state-idle-primary, #888);
  box-shadow: 0 0 0 2px color-mix(in srgb, currentColor 12%, transparent);
}
.dstls-dot--on { background: var(--dsw-alias-state-success-primary, #2ea043); }
.dstls-dot--off { background: var(--dsw-alias-state-error-primary, #d1242f); }
.dstls-dot--pending { background: var(--dsw-alias-state-warn-primary, #bf8700); }
.dstls-label {
  overflow: hidden;
  text-overflow: ellipsis;
}
.dstls-meta {
  color: var(--dsw-alias-label-secondary, inherit);
  opacity: .75;
  font-variant-numeric: tabular-nums;
}
`

    /** Inject the stylesheet once per page, keyed by a stable id. */
    const ensureStyle = () => {
      if (document.getElementById(STYLE_ID) !== null) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      document.head.appendChild(style)
    }

    /** Fill `{name}` placeholders in one dictionary string. */
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (_match, key) => {
      const value = values[key]
      return value === undefined || value === null ? '' : String(value)
    })

    /** Local dictionary translator; the harness locale wins when it is available. */
    const makeTranslator = (locale) => {
      const language = (() => {
        try {
          return String(locale?.language ?? document.documentElement.lang ?? 'ru').slice(0, 2).toLowerCase()
        } catch {
          return 'ru'
        }
      })()
      const dictionary = MESSAGES[language] ?? MESSAGES.ru
      return (key, values = {}) => {
        let template = dictionary[key]
        if (template === undefined && typeof locale?.t === 'function') {
          const fromHarness = locale.t(NS, key, values)
          if (typeof fromHarness === 'string' && fromHarness !== key) template = fromHarness
        }
        return fill(template ?? key, values)
      }
    }

    /** One Telegram line status pill for the sidebar foot. */
    function TgLineStatus({ wide, t }) {
      const [state, setState] = useState({ phase: 'pending' })
      // Последний успешный замер: одиночный таймаут не должен красить линию в красный.
      const lastGoodRef = useRef({ at: 0, data: undefined })

      useEffect(() => {
        let disposed = false
        let timer
        const read = async () => {
          try {
            const response = await fetch(ENDPOINT, { headers: { accept: 'application/json' }, cache: 'no-store' })
            const body = await response.json()
            if (body?.ok === true) lastGoodRef.current = { at: Date.now(), data: body }
            if (!disposed) setState({ phase: 'ready', data: body })
          } catch (error) {
            if (!disposed) setState({ phase: 'ready', data: { ok: false, error: error instanceof Error ? error.message : String(error) } })
          }
          if (!disposed) timer = setTimeout(read, POLL_MS)
        }
        read()
        return () => {
          disposed = true
          clearTimeout(timer)
        }
      }, [])

      const data = state.data
      const lastGood = lastGoodRef.current
      const failed = state.phase !== 'pending' && data?.ok !== true
      const recentGood = lastGood.data !== undefined && Date.now() - lastGood.at < 60_000
      const latency = typeof data?.latencyMs === 'number'
        ? data.latencyMs
        : typeof lastGood.data?.latencyMs === 'number' ? lastGood.data.latencyMs : undefined
      const phase = state.phase === 'pending'
        ? 'pending'
        : data?.ok === true
          ? (latency !== undefined && latency > SLOW_MS ? 'warn' : 'on')
          : recentGood
            ? 'flap'
            : 'off'
      const bot = data?.bot?.username ? `@${data.bot.username}` : t('bot.unknown')

      const title = phase === 'pending'
        ? t('line.pending.title')
        : phase === 'on'
          ? t('line.on.title', { bot, latency: latency ?? '—' })
          : phase === 'warn'
            ? t('line.warn.title', { bot, latency: latency ?? '—' })
            : phase === 'flap'
              ? t('line.flap.title', { reason: data?.error ?? t('reason.unknown') })
              : t('line.off.title', { reason: data?.error ?? t('reason.unknown') })

      const details = data === undefined ? '' : t('details', {
        bot,
        latency: latency ?? '—',
        chats: data?.chats?.total ?? 0,
        offset: data?.offset ?? '—',
        checked: typeof data?.checkedAt === 'number' ? new Date(data.checkedAt).toLocaleTimeString() : '—',
      })

      return h('div', { className: 'dstls-cell' },
        h('div', {
          className: wide ? 'dstls-pill dstls-pill--wide' : 'dstls-pill',
          role: 'status',
          'aria-live': 'polite',
          title: details === '' ? title : `${title}\n\n${details}`,
        },
          h('span', { className: `dstls-dot dstls-dot--${phase === 'warn' || phase === 'flap' ? 'pending' : phase}`, 'aria-hidden': true }),
          wide ? h('span', { className: 'dstls-label' }, t('line.on')) : null,
          wide && (phase === 'on' || phase === 'warn') ? h('span', { className: 'dstls-meta' }, `${latency ?? '—'} ${t('unit.ms')}`) : null,
        ),
      )
    }

    function apply(ctx) {
      ensureStyle()

      const locale = ctx.get('locale')
      const t = makeTranslator(locale)

      ctx.effect(() => ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
        name: 'sidebar.footer.action',
        id: 'tg-line-status',
        order: 40,
      }, (props) => h(TgLineStatus, { ...props, t }))), 'tg-line-status: sidebar foot')
    }

    exports.inject = ['slots']
    exports.apply = apply
    return module.exports
  },
})
