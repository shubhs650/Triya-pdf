// Left panes (§5, M2-08). Each pane is a `rail.*` command with a component;
// tasks add theirs here (search results M2-09, bookmarks M2-10, …). The rail
// shows a button for every registered pane, in this order.
import type { ComponentType } from 'react';
import type { TopicId } from '../help/topics';
import { AttachmentsPane } from '../features/attachments/AttachmentsPane';
import { BookmarksPane } from '../features/bookmarks/BookmarksPane';
import { CommentsPane } from '../features/annotate/comments/CommentsPane';
import { LayersPane } from '../features/layers/LayersPane';
import { LinksPane } from '../features/links/LinksPane';
import { MeasurementsPane } from '../features/measure/pane/MeasurementsPane';
import { SearchPane } from '../features/search/SearchPane';
import { SignaturesPane } from '../features/signatures/SignaturesPane';
import { ThumbnailsPane } from '../features/thumbnails/ThumbnailsPane';

export interface PaneDef {
  /** The pane's `rail.*` command id (its label is `command.<id>`). */
  id: string;
  component: ComponentType;
  /** Help's topic for the pane: F1 with the focus in it opens there (M15-14). */
  helpTopic: TopicId;
}

export const PANES: readonly PaneDef[] = [
  { id: 'rail.bookmarks', component: BookmarksPane, helpTopic: 'bookmarks' },
  { id: 'rail.thumbnails', component: ThumbnailsPane, helpTopic: 'side-panes' },
  { id: 'rail.comments', component: CommentsPane, helpTopic: 'reviewing-comments' },
  // M14-08 (D-76, Q16): next to Comments and Bookmarks.
  { id: 'rail.measurements', component: MeasurementsPane, helpTopic: 'measurements-pane' },
  { id: 'rail.search', component: SearchPane, helpTopic: 'finding-text' },
  { id: 'rail.attachments', component: AttachmentsPane, helpTopic: 'attaching-files' },
  // M15-06 (D-83, Q31): its own rail button.
  { id: 'rail.links', component: LinksPane, helpTopic: 'links' },
  { id: 'rail.layers', component: LayersPane, helpTopic: 'drawing-layers' },
  { id: 'rail.signatures', component: SignaturesPane, helpTopic: 'signing' },
];

export const paneById = (id: string): PaneDef | undefined => PANES.find((p) => p.id === id);
