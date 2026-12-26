import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  closestCorners,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

/**
 * Shared sensor hook for desktop pointer, mobile/tablet touch, and keyboard accessibility.
 */
export function useWorkbenchDndSensors() {
  return useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 180, tolerance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );
}

/**
 * Prefer pointerWithin for accurate container targeting (e.g. dropping palette item into row/new-row),
 * falling back to closestCorners for keyboard/edge drag.
 */
export const hybridCollisionDetection: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  if (pointerCollisions.length > 0) {
    return pointerCollisions;
  }
  return closestCorners(args);
};

export {
  CSS,
  DndContext,
  DragOverlay,
  SortableContext,
  arrayMove,
  closestCenter,
  closestCorners,
  horizontalListSortingStrategy,
  rectSortingStrategy,
  useDraggable,
  useDroppable,
  useSortable,
  verticalListSortingStrategy,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
};
