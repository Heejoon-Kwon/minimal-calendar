import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type FormEvent, type MouseEventHandler, type ReactNode, type RefObject, type SetStateAction } from 'react'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { GripVertical, MoreHorizontal, Plus } from 'lucide-react'
import { fromKey, occursOn, readableDate, sortEvents, sortTodos } from '../calendar'
import { entity, put, type Change, type DateKey, type Item, type PlannerTodo } from '../data/model'
import { EventEntry, type CategoryAnchor, type CategoryLookup } from './calendar-view'
import { ItemMenu } from './item-menu'
import { DropCancel, DropUnscheduled, isBacklogShortcut, TodoDrawer, TodoTrigger } from './todos'
import shared from './ui.module.css'
import styles from './planner.module.css'

export function plannerDateAt(x: number, y: number): DateKey | undefined {
  for (const element of document.elementsFromPoint(x, y)) {
    const date = element.closest<HTMLElement>('[data-planner-date]')?.dataset.plannerDate
    if (date) return date
  }
}

export function plannerRowAt(x: number, y: number) {
  const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-planner-row]')
  if (!row?.dataset.plannerRow) return
  const rect = row.getBoundingClientRect()
  return { id: row.dataset.plannerRow, after: y >= rect.top + rect.height / 2 }
}

export function plannerPlacementChanges(tasks: PlannerTodo[], task: PlannerTodo, date: DateKey | null, position?: string): Change[] {
  const list = sortTodos(tasks.filter(candidate => candidate.date === date && candidate.id !== task.id))
  const index = position ? list.findIndex(candidate => candidate.id === position) : list.length
  list.splice(index < 0 ? list.length : index, 0, { ...task, date })
  return list.flatMap((value, index) =>
    value.id === task.id || value.sort_order !== index ? [put('items', { ...value, sort_order: index })] : [])
}

function PlannerWeek({ days, index, currentPeriod, children }: { days: DateKey[]; index: number; currentPeriod: boolean; children: ReactNode }) {
  const daysRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const week = daysRef.current
    if (!week) return
    const agendas = Array.from(week.querySelectorAll<HTMLElement>('[data-planner-agenda-content]'))
    const alignAgendas = () => {
      const tallest = Math.max(0, ...agendas.map(agenda => agenda.getBoundingClientRect().height))
      week.style.setProperty('--agenda-height', `${tallest}px`)
    }
    alignAgendas()
    // Measure the natural content so increasing the shared height does not trigger another resize.
    const observer = new ResizeObserver(alignAgendas)
    agendas.forEach(agenda => observer.observe(agenda))
    return () => observer.disconnect()
  }, [])

  return <section className={styles.week} aria-labelledby={`week-${index}`}>
    <div className={styles.weekHeading}>
      <h2 id={`week-${index}`}>{currentPeriod ? (index === 0 ? '이번 주' : '다음 주') : (index === 0 ? '첫째 주' : '둘째 주')}</h2>
      <span>{days[0].slice(5).replace('-', '.')} – {days[6].slice(5).replace('-', '.')}</span>
    </div>
    <div ref={daysRef} className={styles.days}>{children}</div>
  </section>
}

function PlannerDay({ date, today, weekend, todayElement, children }: {
  date: DateKey; today: boolean; weekend: boolean; todayElement: RefObject<HTMLElement | null>; children: ReactNode
}) {
  const { isOver, setNodeRef } = useDroppable({ id: `planner:${date}`, data: { date } })
  const ref = useCallback((element: HTMLElement | null) => {
    setNodeRef(element)
    if (today) todayElement.current = element
  }, [setNodeRef, today, todayElement])
  return <section ref={ref} data-planner-date={date} data-today={today} data-weekend={weekend} data-over={isOver}
    className={styles.day} aria-label={readableDate(date)}>{children}</section>
}

function TaskTitle({ task, label, click, menu, picking, grip = false, reorderOnly = grip }: {
  task: PlannerTodo; label: string; click: MouseEventHandler<HTMLButtonElement>; menu: (x: number, y: number) => void; picking: boolean; grip?: boolean; reorderOnly?: boolean
}) {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: grip ? `reorder:${task.id}` : task.id, data: { itemId: task.id, reorderOnly }, disabled: picking })
  return <button ref={setNodeRef} {...listeners} className={grip ? shared.rowIcon : styles.taskText} data-planner-task={task.id} data-drag-source={isDragging}
    aria-label={label} onClick={click} onKeyDown={event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      event.preventDefault()
      const rect = event.currentTarget.getBoundingClientRect()
      menu(rect.left, rect.bottom)
    }}>{grip ? <GripVertical size={15} /> : task.title}</button>
}

const weekdays = ['일', '월', '화', '수', '목', '금', '토']

function TaskInput({ label, value, submit, cancel }: {
  label: string; value?: string; submit: (text: string) => Promise<void>; cancel: () => void
}) {
  const [text, setText] = useState(value ?? '')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    try {
      await submit(text.trim())
      if (value === undefined) setText('')
    } catch {
      // Leave the draft in place when saving fails.
    } finally {
      setBusy(false)
      if (value === undefined) input.current?.focus()
    }
  }

  return <form className={styles.inlineForm} onSubmit={save} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); cancel() }
  }}>
    <input ref={input} aria-label={label} placeholder="할 일 입력" value={text} required
      autoComplete="off" onChange={event => setText(event.target.value)} />
    <button type="submit" className={shared.secondary} disabled={busy}>저장</button>
  </form>
}

export function Planner({ weeklyTasks, openEvent, quickCategory, eventDragging, reorderOnly, dropRow, today, weeks, currentPeriod, events, tasks, category, categoryId, apply, scrollRequest, open, setOpen, draggedTask, cancelDrag, shortcutKey }: {
  today: DateKey; weeks: DateKey[][]; currentPeriod: boolean; events: Item[]; tasks: PlannerTodo[]; category: CategoryLookup; categoryId: string
  apply: (changes: Change[]) => Promise<void>; scrollRequest: number; open: boolean; setOpen: Dispatch<SetStateAction<boolean>>
  weeklyTasks: PlannerTodo[]; openEvent: (item: Item) => void; quickCategory: (anchor: CategoryAnchor) => void
  eventDragging: boolean; reorderOnly: boolean; dropRow?: ReturnType<typeof plannerRowAt>
  draggedTask?: PlannerTodo; cancelDrag: () => void; shortcutKey: string
}) {
  const { setNodeRef: backlogDropRef } = useDroppable({ id: 'planner-backlog', disabled: !reorderOnly })
  const weeklyOrder = Boolean(draggedTask && weeklyTasks.some(task => task.id === draggedTask.id))
  const { setNodeRef: weeklyDropRef } = useDroppable({ id: 'planner-weekly', disabled: !weeklyOrder })
  const dragging = Boolean(draggedTask) || eventDragging
  const [pull, setPull] = useState(0)
  const [weeklyOpen, setWeeklyOpen] = useState(false)
  const weeklyTrigger = useRef<HTMLButtonElement>(null)
  const [moving, setMoving] = useState<string>()
  const [adding, setAdding] = useState<DateKey | 'unscheduled'>()
  const [editing, setEditing] = useState<string>()
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>()
  const [completion, setCompletion] = useState<Record<string, boolean>>({})
  const trigger = useRef<HTMLButtonElement>(null)
  const todayElement = useRef<HTMLElement>(null)
  const plannerElement = useRef<HTMLElement>(null)
  const periodStart = weeks[0][0]
  useLayoutEffect(() => { if (plannerElement.current) plannerElement.current.scrollTop = 0 }, [periodStart])
  const pendingTask = tasks.find(task => task.id === moving)

  useEffect(() => {
    if (scrollRequest) todayElement.current?.scrollIntoView({ block: 'nearest' })
  }, [scrollRequest])

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || dragging || (event.target instanceof HTMLElement && event.target.closest('dialog'))) return
      if (event.key === 'Escape') {
        if (menu) { setMenu(undefined); return }
        if (moving) { setMoving(undefined); return }
        if (editing) { setEditing(undefined); return }
        if (adding) { setAdding(undefined); return }
        if (weeklyOpen) { setWeeklyOpen(false); weeklyTrigger.current?.focus(); return }
        if (open) { setOpen(false); trigger.current?.focus() }
        return
      }
      if (isBacklogShortcut(event, shortcutKey) && !moving && !menu
        && !(event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input,textarea,select')))) {
        event.preventDefault()
        setWeeklyOpen(false)
        setOpen(value => !value)
        trigger.current?.focus()
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [adding, dragging, editing, menu, moving, open, setOpen, shortcutKey, weeklyOpen])

  const listFor = (date: DateKey | null, weekly = false) => sortTodos((weekly ? weeklyTasks : tasks).filter(task => task.date === date)
    .map(task => task.id in completion ? { ...task, completed: completion[task.id] } : task))

  function toggleTask(task: PlannerTodo, checked: boolean) {
    setCompletion(current => ({ ...current, [task.id]: checked }))
    void apply([put('items', { ...task, completed: checked })]).catch(() => undefined).finally(() => {
      setCompletion(current => {
        const next = { ...current }
        delete next[task.id]
        return next
      })
    })
  }

  function add(date: DateKey | null, title: string, weekly: boolean) {
    const list = listFor(date, weekly)
    return apply([put('items', {
      ...entity(), title, date, planner_todo: true, ...(weekly && { weekly_checklist: true }), category_id: categoryId, start_time: null, end_time: null,
      completed: false, sort_order: (list.at(-1)?.sort_order ?? 0) + 1,
    })])
  }

  function place(task: PlannerTodo, date: DateKey | null, position?: string, weekly = false) {
    if (position === task.id) { setMoving(undefined); return }
    const changes = plannerPlacementChanges(listFor(date, weekly), task, date, position)
    void apply(changes).then(() => setMoving(undefined)).catch(() => undefined)
  }

  function rows(date: DateKey | null, weekly = false) {
    const list = listFor(date, weekly)
    const picked = weekly ? list.find(task => task.id === moving) : pendingTask
    const listRef = weekly ? weeklyDropRef : date === null ? backlogDropRef : undefined
    return <ul ref={listRef} className={styles.taskList}>{list.map(task => {
      const showMenu = (x: number, y: number) => { if (!moving && !dragging) setMenu({ id: task.id, x, y }) }
      return <li key={task.id} data-planner-row={task.id} data-insert={dropRow?.id === task.id ? (dropRow.after ? 'after' : 'before') : undefined}
        data-done={task.completed} data-moving={task.id === moving} className={styles.taskRow}
        onContextMenu={event => {
          event.preventDefault()
          if (!(event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === 'touch')) showMenu(event.clientX, event.clientY)
        }}>
        {editing === task.id ? <TaskInput label="할 일 편집" value={task.title} cancel={() => setEditing(undefined)}
          submit={async title => { await apply([put('items', { ...task, title })]); setEditing(undefined) }} />
          : <>
            <label className={styles.checkTarget}>
              <input type="checkbox" checked={task.completed} aria-label={`${task.title} 완료`} disabled={!!moving || task.id in completion}
                onChange={event => toggleTask(task, event.target.checked)} />
            </label>
            <TaskTitle task={task} label={picked && picked.id !== task.id ? (picked.date === date ? `${task.title} 앞에 놓기` : `${task.title} 날짜로 이동`) : task.title}
              menu={showMenu} picking={!!moving} reorderOnly={weekly} click={() => {
                if (picked) place(picked, date, picked.date === date ? task.id : undefined, weekly)
                else { setMoving(task.id); setAdding(undefined) }
              }} />
            {!moving && <div className={styles.taskActions}>
              {!date && !weekly && <TaskTitle grip task={task} label={`${task.title} 순서 이동`} menu={showMenu} picking={false}
                click={() => { setMoving(task.id); setAdding(undefined) }} />}
              <button className={styles.taskMenu} aria-label={`${task.title} 메뉴`} onClick={event => {
                const rect = event.currentTarget.getBoundingClientRect()
                showMenu(rect.right, rect.bottom)
              }}><MoreHorizontal size={16} /></button>
            </div>}
          </>}
      </li>
    })}</ul>
  }

  function entry(date: DateKey | null, weekly = false) {
    const key = weekly ? 'weekly' : date ?? 'unscheduled'
    if (weekly && moving) return <button className={styles.place} onClick={() => setMoving(undefined)}>순서 이동 취소</button>
    if (pendingTask) return <button className={styles.place} onClick={() => place(pendingTask, date)}>
      <GripVertical size={14} /> {date ? '이 날짜 맨 아래에 놓기' : '날짜 미정으로 이동'}
    </button>
    const label = weekly ? '주간 할 일' : date ? `${readableDate(date)} 할 일` : '미정 할 일'
    if (adding === key) return <TaskInput label={label} submit={text => add(date, text, weekly)} cancel={() => setAdding(undefined)} />
    return <button className={styles.quickAdd} aria-label={`${label} 추가`}
      onClick={() => { setEditing(undefined); setAdding(key) }}><Plus size={15} /> 할 일 추가</button>
  }

  return <>
    <section ref={plannerElement} className={styles.planner} aria-label="2주 계획" data-planner-scroll>
      {weeks.map((week, index) => <PlannerWeek key={week[0]} days={week} index={index} currentPeriod={currentPeriod}>
        {week.map(date => {
          const day = fromKey(date)
          const agenda = sortEvents(events.filter(item => occursOn(item, date)))
          return <PlannerDay key={date} date={date} today={date === today} weekend={day.getDay() === 0 || day.getDay() === 6}
            todayElement={todayElement}>
            <h3>{pendingTask
              ? <button className={styles.dateTarget} aria-label={`${readableDate(date)}에 놓기`} onClick={() => place(pendingTask, date)}>{day.getDate()}일</button>
              : <strong>{day.getDate()}</strong>} {weekdays[day.getDay()]}</h3>
            <div className={styles.agenda} aria-label="캘린더 일정">
              <div data-planner-agenda-content className={styles.agendaContent}>
                {agenda.map(item => <EventEntry key={item.id} item={item} category={category(item.category_id)}
                  className={styles.agendaItem} timeClassName={styles.agendaTime} occurrenceDate={date}
                  interactive={!dragging && !moving} open={() => openEvent(item)} quick={quickCategory} />)}
              </div>
            </div>
            <div className={styles.dailyTasks}>{rows(date)}{entry(date)}</div>
          </PlannerDay>
        })}
      </PlannerWeek>)}
    </section>
    <footer className={shared.todoDock}>
      {dragging ? <div className={shared.dropActions}>
        <DropCancel cancel={cancelDrag} />
        {draggedTask?.date && <DropUnscheduled label="미정 할 일" />}
      </div> : pendingTask ? <div className={styles.moving} role="status"><span>{pendingTask.title}</span>
        <button className={shared.secondary} onClick={() => place(pendingTask, null)}>날짜 미정</button>
        <button className={shared.secondary} onClick={() => setMoving(undefined)}>이동 취소</button>
      </div> : <div className={styles.dockActions}><TodoTrigger buttonRef={trigger} count={listFor(null).length} open={open} label="미정 할 일" shortcutKey={shortcutKey}
        toggle={() => { setWeeklyOpen(false); setOpen(value => !value) }} reveal={() => { setWeeklyOpen(false); setOpen(true) }} pull={setPull} />
        <button ref={weeklyTrigger} className={shared.todoFab} aria-expanded={weeklyOpen} aria-controls="weekly-panel"
          onClick={() => { setOpen(false); setWeeklyOpen(value => !value) }}>주간 체크리스트</button>
      </div>}
    </footer>
    <TodoDrawer tall open={open && (!dragging || (reorderOnly && !weeklyOrder))} side="bottom" pull={pull} label="미정 할 일" count={listFor(null).length}
      close={() => { setOpen(false); setMoving(undefined); trigger.current?.focus() }}>
      <div className={`${shared.todoBody} ${styles.drawerList}`} data-planner-scroll={reorderOnly ? true : undefined}>{rows(null)}</div>
      <div className={styles.drawerEntry}>{entry(null)}</div>
    </TodoDrawer>
    <TodoDrawer tall id="weekly-panel" open={weeklyOpen && (!dragging || weeklyOrder)} side="bottom" pull={0} label="주간 체크리스트" count={weeklyTasks.length}
      close={() => { setWeeklyOpen(false); setMoving(undefined); weeklyTrigger.current?.focus() }}>
      <div className={`${shared.todoBody} ${styles.drawerList}`} data-planner-scroll={weeklyOrder ? true : undefined}>{rows(null, true)}</div>
      <div className={styles.drawerEntry}>{entry(null, true)}</div>
    </TodoDrawer>
    {menu && <ItemMenu x={menu.x} y={menu.y} label="할 일 메뉴" close={() => setMenu(undefined)}
      edit={() => { setAdding(undefined); setEditing(menu.id); setMenu(undefined) }} remove={() => {
      void apply([{ collection: 'items', id: menu.id, value: null }]).then(() => {
        if (editing === menu.id) setEditing(undefined)
      }).catch(() => undefined)
      setMenu(undefined)
    }} />}
  </>
}
