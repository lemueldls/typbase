// Calendar plugin. Events come from two places: the plugin's own `events`
// collection (structured, typed) and daily notes, where lines shaped like
// `- 10:00 Dentist` become events. Daily notes are read through the normal
// `#typbase.query` channel and written through `app.page-append`.
//
// The widget and the pane are two surfaces of one instance, so both read the
// same event list.

#import "/typbase/lib.typ" as typbase
#import "/typbase/ui.typ": *


#let pad(value) = if value < 10 { "0" + str(value) } else { str(value) }

#let iso-date(year, month, day) = str(year) + "-" + pad(month) + "-" + pad(day)

#let days-in-month(year, month) = {
  if month == 2 {
    if calc.rem(year, 4) == 0 and (calc.rem(year, 100) != 0 or calc.rem(year, 400) == 0) {
      29
    } else {
      28
    }
  } else if month == 4 or month == 6 or month == 9 or month == 11 {
    30
  } else {
    31
  }
}

#let shift-month(key, delta) = {
  let year = int(key.slice(0, 4))
  let month = int(key.slice(5, 7))
  let total = year * 12 + month - 1 + delta
  let next-year = calc.div-euclid(total, 12)
  let next-month = calc.rem-euclid(total, 12) + 1

  str(next-year) + "-" + pad(next-month)
}

#let month-label(key) = {
  let year = int(key.slice(0, 4))
  let month = int(key.slice(5, 7))

  datetime(year: year, month: month, day: 1).display("[month repr:long] [year]")
}

#let date-parts(key) = (
  year: int(key.slice(0, 4)),
  month: int(key.slice(5, 7)),
  day: int(key.slice(8, 10)),
)

#let format-date(key) = {
  if key.len() < 10 { return key }
  let parts = date-parts(key)
  let date = datetime(year: parts.year, month: parts.month, day: parts.day)

  date.display("[weekday], [month repr:long] [day]")
}

#let current-month(view, ctx) = {
  let key = view.at("month", default: "")
  if key == "" { ctx.today.slice(0, 7) } else { key }
}

#let weekday-labels = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


// `daily/2026-09-14.typ` -> `2026-09-14`.
#let date-of(page) = page.path.slice(6, 16)

#let is-digit(ch) = "0123456789".contains(ch)

// A note line becomes an event when it starts with a list marker. An
// `HH:MM` prefix is kept as the time.
#let parse-note-line(line) = {
  let trimmed = line.trim()
  if not trimmed.starts-with("- ") { return none }

  let rest = trimmed.slice(2).trim()
  if rest == "" { return none }

  if (
    rest.len() >= 6
      and is-digit(rest.at(0))
      and is-digit(rest.at(1))
      and rest.at(2) == ":"
      and is-digit(rest.at(3))
      and is-digit(rest.at(4))
  ) {
    (time: rest.slice(0, 5), title: rest.slice(5).trim())
  } else {
    (time: "", title: rest)
  }
}

#let note-day(month) = {
  let out = ()
  for page in typbase.query("daily", filter: month) {
    let content = typbase.query("content", filter: page.id)
    if content != none {
      for line in content.text.split("\n") {
        let parsed = parse-note-line(line)
        if parsed != none and parsed.title != "" {
          out.push((
            id: "note-" + page.id + "-" + str(out.len()),
            title: parsed.title,
            time: parsed.time,
            date: date-of(page),
            source: "note",
            pageId: page.id,
          ))
        }
      }
    }
  }

  out
}

#let collection-events(state) = state.at("events", default: ())
#let all-events(state, month) = collection-events(state) + note-day(month)
#let event-title(event) = event.at("title", default: "Untitled")
#let events-on(events, date) = {
  let matching = events.filter(event => event.at("date", default: "") == date)
  matching.sorted(key: event => (event.at("time", default: ""), event-title(event)))
}


#let step(state, view, action, ctx) = {
  let name = action.name

  if name == "calendar.select" {
    let date = action.args.at("date", default: ctx.today)
    ops-view((selected: date, month: date.slice(0, 7)))
  } else if name == "calendar.prev" or name == "calendar.next" {
    let delta = if name == "calendar.prev" { -1 } else { 1 }
    let month = shift-month(action.args.at("month", default: current-month(view, ctx)), delta)
    let selected = view.at("selected", default: ctx.today)
    // Keep the day panel in the month the grid shows. A selected day from
    // another month has no cell to mark, which reads as a broken calendar.
    let next-selected = if selected.slice(0, 7) == month { selected } else { month + "-01" }
    ops-view((month: month, selected: next-selected))
  } else if name == "event.create" {
    let title = action.fields.at("title", default: "").trim()
    let date = action.fields.at("date", default: "")
    let date = if date == "" { action.args.at("date", default: ctx.today) } else { date }
    if title == "" {
      (:)
    } else {
      ops-both(
        (
          op-append("events", (
            id: action.id,
            title: title,
            date: date,
            time: action.fields.at("time", default: ""),
          )),
        ),
        (selected: date, month: date.slice(0, 7)),
      )
    }
  } else if name == "event.remove" {
    ops-state((op-remove("events", action.args.at("id", default: "")),))
  } else {
    (:)
  }
}


#let weekday-row() = html.elem("div", attrs: (class: "cal-weekdays"), [
  #for label in weekday-labels [
    #html.elem("span", label)
  ]
])

#let month-grid(events, year, month, today-iso, selected) = {
  let first-weekday = datetime(year: year, month: month, day: 1).weekday()
  let offset = if first-weekday == none { 0 } else { first-weekday - 1 }
  let total = days-in-month(year, month)

  let cells = ()
  for _ in range(offset) { cells.push(none) }
  for day in range(1, total + 1) { cells.push(day) }
  while calc.rem(cells.len(), 7) != 0 { cells.push(none) }

  let rendered = ()
  for index in range(cells.len()) {
    let cell = cells.at(index)
    if cell == none {
      rendered.push(html.elem(
        "div",
        attrs: (class: "cal-day cal-day--empty", "aria-hidden": "true"),
      ))
    } else {
      let iso = iso-date(year, month, cell)
      let day-events = events-on(events, iso)
      let count = day-events.len()
      let tone = if iso == selected {
        " cal-day--selected"
      } else if iso == today-iso {
        " cal-day--today"
      } else {
        ""
      }
      let count-label = if count == 1 { "1 event" } else { str(count) + " events" }

      rendered.push(html.elem(
        "button",
        attrs: (
          type: "button",
          class: "cal-day" + tone,
          "data-tb-action": "calendar.select",
          "data-tb-args": json.encode((date: iso)),
          "aria-label": format-date(iso) + ", " + count-label,
          "aria-pressed": if iso == selected { "true" } else { "false" },
        ),
        [
          #html.elem("span", attrs: (class: "cal-day__number"), str(cell))
          #html.elem("span", attrs: (class: "cal-events"), [
            #for event in day-events.slice(0, calc.min(2, count)) [
              #html.elem(
                "span",
                attrs: (class: "cal-event", title: event-title(event)),
                event-title(event),
              )
            ]
            #if count > 2 [
              #html.elem("span", attrs: (class: "cal-day__more"), "+" + str(count - 2) + " more")
            ]
          ])
          #html.elem("span", attrs: (class: "cal-dots"), [
            #for _index in range(calc.min(3, count)) [
              #html.elem("span", attrs: (class: "cal-dot"))
            ]
          ])
        ],
      ))
    }
  }

  html.elem("div", attrs: (class: "cal-grid"), [
    #for cell in rendered [
      #cell
    ]
  ])
}

#let month-panel(ctx, month, events, selected) = {
  let year = int(month.slice(0, 4))
  let month-number = int(month.slice(5, 7))
  let count = events.filter(event => event.at("date", default: "").starts-with(month)).len()
  let summary = if count == 0 {
    "No events yet"
  } else if count == 1 {
    "1 event"
  } else {
    str(count) + " events"
  }

  panel(body: [
    #html.elem("div", attrs: (class: "cal-header"), [
      #html.elem("div", attrs: (class: "cal-heading"), [
        #html.elem("h3", attrs: (class: "cal-month-label"), month-label(month))
        #muted(body: summary)
      ])
      #html.elem("div", attrs: (class: "cal-nav"), [
        #icon-button(
          "chevron_left",
          action: "calendar.prev",
          args: (month: month),
          label: "Previous month",
        )
        #button("Today", action: "calendar.select", args: (date: ctx.today), kind: "ghost")
        #icon-button(
          "chevron_right",
          action: "calendar.next",
          args: (month: month),
          label: "Next month",
        )
      ])
    ])
    #weekday-row()
    #month-grid(events, year, month-number, ctx.today, selected)
  ])
}

#let day-panel(events, selected, today) = {
  let day-events = events-on(events, selected)
  let count = day-events.len()

  panel(body: [
    #html.elem("div", attrs: (class: "cal-day-head"), [
      #html.elem("h3", attrs: (class: "cal-day-title"), format-date(selected))
      #if selected == today [
        #badge(body: "Today", tone: "accent")
      ]
      #if count > 0 [
        #badge(body: if count == 1 { "1 event" } else { str(count) + " events" })
      ]
    ])

    #if count == 0 [
      #empty(body: "No events on this day. Add one below.")
    ] else [
      #html.elem("div", attrs: (class: "cal-event-list"), [
        #for event in day-events [
          #html.elem("div", attrs: (class: "cal-event-row"), [
            #html.elem(
              "span",
              attrs: (class: "cal-event-row__time"),
              if event.at("time", default: "") == "" {
                "All day"
              } else {
                event.at("time", default: "")
              },
            )
            #html.elem(
              "span",
              attrs: (class: "cal-event-row__title"),
              event-title(event),
            )
            #html.elem("span", attrs: (class: "cal-event-row__actions"), [
              #if event.at("source", default: "") == "note" [
                #badge(body: "note")
              ] else [
                #icon-button(
                  "close",
                  action: "event.remove",
                  args: (id: event.id),
                  label: "Remove " + event-title(event),
                  size: "small",
                )
              ]
            ])
          ])
        ]
      ])
    ]
  ])
}

#let new-event-panel(selected) = panel(title: "New event", body: [
  #form(body: [
    #field("Title", "title", placeholder: "Dentist appointment")
    #row(body: [
      #field("Date", "date", value: selected, kind: "date")
      #field("Time", "time", placeholder: "09:30", kind: "time")
    ])
    #button("Add event", action: "event.create", args: (date: selected), kind: "primary")
  ])
])

#let daily-panel(ctx, selected) = panel(title: "Daily note", body: [
  #muted(body: "Lines that start with - and a time become events.")
  #form(body: [
    #field("Line", "text", placeholder: "09:30 Dentist")
    #row(body: [
      #button(
        "Add to daily note",
        action: "app.page-append",
        args: (date: selected, prefix: "- "),
        kind: "ghost",
      )
      #button(
        "Open daily note",
        action: "app.create-daily",
        args: (date: selected),
        kind: "ghost",
      )
    ])
  ])
])


#let widget(ctx) = {
  let patch = if ctx.action != none { step(ctx.state, ctx.view, ctx.action, ctx) } else { (:) }
  let today-events = events-on(all-events(ctx.state, ctx.today.slice(0, 7)), ctx.today)

  surface(
    [
      #panel(body: [
        #html.elem("div", attrs: (class: "cal-widget-heading"), [
          #html.elem("span", attrs: (class: "cal-widget-title"), "Today")
          #muted(body: format-date(ctx.today))
        ])
        #if today-events.len() == 0 [
          #empty(body: "No events today.")
          #muted(body: "Open the calendar to plan your day.")
        ] else [
          #html.elem("div", attrs: (class: "cal-widget-events"), [
            #for event in today-events [
              #html.elem("div", attrs: (class: "cal-widget-event"), [
                #html.elem(
                  "span",
                  attrs: (class: "cal-widget-event__time"),
                  if event.at("time", default: "") == "" {
                    "All day"
                  } else {
                    event.at("time", default: "")
                  },
                )
                #html.elem(
                  "span",
                  attrs: (class: "cal-widget-event__title"),
                  event-title(event),
                )
              ])
            ]
          ])
        ]
        #button(
          "Open calendar",
          action: "app.open-plugin",
          args: (instanceId: ctx.instance.id),
          kind: "ghost",
        )
      ])
    ],
    ..patch,
  )
}

#let pane(ctx) = {
  let patch = if ctx.action != none { step(ctx.state, ctx.view, ctx.action, ctx) } else { (:) }
  let view = ctx.view
  let month = current-month(view, ctx)
  let selected = view.at("selected", default: ctx.today)
  let grid-events = all-events(ctx.state, month)
  let day-events = if selected.slice(0, 7) == month {
    grid-events
  } else {
    grid-events + note-day(selected.slice(0, 7))
  }

  surface(
    [
      #html.elem("div", attrs: (class: "cal-layout"), [
        #month-panel(ctx, month, grid-events, selected)
        #html.elem("div", attrs: (class: "cal-side"), [
          #day-panel(day-events, selected, ctx.today)
          #new-event-panel(selected)
          #daily-panel(ctx, selected)
        ])
      ])
    ],
    ..patch,
  )
}
