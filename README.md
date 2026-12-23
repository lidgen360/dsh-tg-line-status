# dsh-tg-line-status

Виджет в подвале сайдбара DeepSeek Harness: показывает, жива ли Telegram-линия
моста `dsh-telegram-bridge`, и за какое время бот отвечает на Bot API.

## Что даёт

- Строка в подвале сайдбара: точка состояния и задержка ответа бота.
- Плагин сам опрашивает Bot API (`getMe`) и отдаёт снимок на `GET /dsh-tg/status`.
- Короткий кэш (10 секунд): открытая страница, которая опрашивает виджет, не
  превращается в поток запросов к Bot API.
- Если бот не отвечает дольше 15 секунд, линия считается мёртвой.
- Токен и состояние моста читаются из `~/.dsh/secrets/telegram-bridge/token` и
  `~/.dsh/state/telegram-bridge/state.json` (их пишет сам мост).

## Установка

```bash
dsh plugin install <путь-к-плагину>
```

Затем включить бандл `@local/tg-line-status` в профиле. Нужен плагин
[`dsh-telegram-bridge`](https://github.com/lidgen360/dsh-telegram-bridge).

## Файлы

| Файл | Что |
|---|---|
| `index.js` | Host-половина: опрос Bot API, кэш и маршрут `/dsh-tg/status` |
| `client.js` | Виджет в подвале сайдбара |
| `cordis.patch.yml` | Строка бандла |
| `locale/` | Тексты RU и EN |
| `icon.svg` | Иконка |

## Лицензия

MIT © Lidgen 360
