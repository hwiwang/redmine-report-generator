import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DataTable, zhAlphanumericSort, type DataTableColumnDef } from './DataTable';

interface RowItem {
  id: number;
  name: string;
}

const COLUMNS: DataTableColumnDef<RowItem>[] = [
  {
    id: 'select',
    enableSorting: false,
    header: ({ table }) => (
      <input
        type="checkbox"
        aria-label="全选"
        checked={table.getIsAllRowsSelected()}
        onChange={table.getToggleAllRowsSelectedHandler()}
      />
    ),
    cell: ({ row }) => (
      <input
        type="checkbox"
        aria-label={`选择 ${row.original.id}`}
        checked={row.getIsSelected()}
        onChange={row.getToggleSelectedHandler()}
      />
    ),
  },
  {
    id: 'id',
    accessorKey: 'id',
    header: 'ID',
    sortFn: (a, b) => a.original.id - b.original.id,
  },
  {
    id: 'name',
    accessorKey: 'name',
    header: '名称',
    sortFn: (a, b) => zhAlphanumericSort(a.original.name, b.original.name),
  },
];

describe('DataTable UI primitive wrapper', () => {
  it('renders semantic sortable headers with aria-sort and supports row selection', () => {
    const onSelect = vi.fn();
    render(
      <DataTable
        data={[
          { id: 20, name: 'B项' },
          { id: 5, name: 'A项' },
        ]}
        columns={COLUMNS}
        getRowId={(r) => String(r.id)}
        caption="测试台账"
        rowSelection={{}}
        onRowSelectionChange={onSelect}
      />
    );

    const idBtn = screen.getByRole('button', { name: 'ID' });
    const idTh = idBtn.closest('th');
    expect(idTh).toHaveAttribute('scope', 'col');
    expect(idTh).not.toHaveAttribute('aria-sort');

    // Click once -> descending or ascending (TanStack default for number column is desc or asc)
    fireEvent.click(idBtn);
    const firstSort = idTh?.getAttribute('aria-sort');
    expect(firstSort === 'ascending' || firstSort === 'descending').toBe(true);

    // Click row checkbox -> invokes onRowSelectionChange
    fireEvent.click(screen.getByLabelText('选择 20'));
    expect(onSelect).toHaveBeenCalledWith({ '20': true });
  });

  it('displays empty message when data is empty', () => {
    render(
      <DataTable
        data={[]}
        columns={COLUMNS}
        getRowId={(r) => String(r.id)}
        caption="空表"
        emptyMessage="暂无匹配数据"
      />
    );
    expect(screen.getByText('暂无匹配数据')).toBeInTheDocument();
  });
});
