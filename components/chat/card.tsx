"use client"

import { CalendarCard } from "@/components/chat/card-calendar"
import { EmailCard } from "@/components/chat/card-email"
import { FormCard } from "@/components/chat/card-form"
import { GalleryCard } from "@/components/chat/card-gallery"
import { ItemsCard } from "@/components/chat/card-items"
import { MapCard } from "@/components/chat/card-map"
import {
  ChecklistCard,
  ComparisonCard,
  EditCard,
  NumbersCard,
  SourcesCard,
} from "@/components/chat/card-simple"
import {
  DayCard,
  InboxCard,
  PullCard,
  TasksCard,
} from "@/components/chat/card-service"
import { TableCard } from "@/components/chat/card-table"
import type { CardPart } from "@/lib/types"

/** A bot gives the data, and it is drawn here. */
export function Card({ card, message }: { card: CardPart; message: string }) {
  switch (card.kind) {
    case "table":
      return <TableCard card={card} message={message} />
    case "email":
      return <EmailCard card={card} message={message} />
    case "form":
      return <FormCard card={card} message={message} />
    case "numbers":
      return <NumbersCard card={card} message={message} />
    case "comparison":
      return <ComparisonCard card={card} message={message} />
    case "edit":
      return <EditCard card={card} message={message} />
    case "calendar":
      return <CalendarCard card={card} message={message} />
    case "checklist":
      return <ChecklistCard card={card} message={message} />
    case "gallery":
      return <GalleryCard card={card} message={message} />
    case "sources":
      return <SourcesCard card={card} message={message} />
    case "map":
      return <MapCard card={card} message={message} />
    case "items":
      return <ItemsCard card={card} message={message} />
    case "pull":
      return <PullCard card={card} message={message} />
    case "inbox":
      return <InboxCard card={card} message={message} />
    case "day":
      return <DayCard card={card} message={message} />
    case "tasks":
      return <TasksCard card={card} message={message} />
  }
}
