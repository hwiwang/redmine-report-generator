(function () {
  const STANDARD_FIELDS = [
    { key: 'subject', label: '主题 / Subject', defaultSpan: 12 },
    { key: 'description', label: '详细说明 / Description', defaultSpan: 12 },
    { key: 'project', label: '项目 / Project', defaultSpan: 4 },
    { key: 'tracker', label: '类型 / Tracker', defaultSpan: 4 },
    { key: 'status', label: '状态 / Status', defaultSpan: 4 },
    { key: 'priority', label: '优先级 / Priority', defaultSpan: 4 },
    { key: 'assignedTo', label: '责任人 / Assignee', defaultSpan: 4 },
    { key: 'author', label: '提出人 / Author', defaultSpan: 4 },
    { key: 'startDate', label: '发现日期 / Start', defaultSpan: 4 },
    { key: 'dueDate', label: '整改期限 / Due', defaultSpan: 4 },
    { key: 'closedOn', label: '关闭时间 / Closed', defaultSpan: 4 },
    { key: 'doneRatio', label: '完成度 / Done%', defaultSpan: 4 },
    { key: 'id', label: '编号 / ID', defaultSpan: 3 },
  ];

  const SPECIAL_BLOCKS = [
    { kind: 'journals', label: '历史处理记录 / Journals', defaultSpan: 12 },
    { kind: 'nonImageFiles', label: '非图片附件 / Files', defaultSpan: 12 },
    { kind: 'text', label: '自定义文本 / Static Text', defaultSpan: 12, staticText: '备注说明 / Remarks: ' },
    { kind: 'signature', label: '验收签字栏 / Sign-Off', defaultSpan: 12 },
  ];

  let seq = 1;
  const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${seq++}`;

  const designerState = {
    enabled: false,
    hasUserCustomized: false,
    selectedBlockId: null,
    scopedCustomFields: [],
    sampleIssue: null,
    dragPayload: null, // { type: 'palette', item } | { type: 'block', rowId, blockId } | { type: 'row', rowId }
    onLayoutChange: null,
    onSavePreset: null,
    onPreviewLayout: null,
    layout: {
      version: 1,
      name: '标准双图对比',
      page: {
        orientation: 'portrait',
        showCover: true,
        showCoverSignature: true,
        showSummary: true,
        cardPageMode: 'flow',
        accentColor: '#1b365d',
      },
      cardHeader: { show: true, showBadges: true },
      cardRows: [],
    },
  };

  const $d = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function makeBlock(spec) {
    return {
      id: uid('blk'),
      kind: spec.kind,
      fieldKey: spec.fieldKey,
      label: spec.label,
      showLabel: spec.showLabel !== undefined ? spec.showLabel : true,
      colSpan: spec.colSpan || 4,
      align: spec.align || 'left',
      fontSize: spec.fontSize || 'md',
      bold: Boolean(spec.bold),
      bgColor: spec.bgColor || '#ffffff',
      imageHeightPx: spec.imageHeightPx || 190,
      staticText: spec.staticText || '',
    };
  }

  function buildStarterLayout(presetKey) {
    const nonAtt = designerState.scopedCustomFields.filter((cf) => cf.field_format !== 'attachment');
    const att = designerState.scopedCustomFields.filter((cf) => cf.field_format === 'attachment');

    const rows = [];
    if (presetKey === 'compact') {
      rows.push({
        id: uid('row'),
        blocks: [
          makeBlock({ kind: 'field', fieldKey: 'project', label: '项目 / Project', colSpan: 4 }),
          makeBlock({ kind: 'field', fieldKey: 'assignedTo', label: '责任人 / Assignee', colSpan: 4 }),
          makeBlock({ kind: 'field', fieldKey: 'dueDate', label: '整改期限 / Due', colSpan: 4 }),
        ],
      });
    } else {
      rows.push({
        id: uid('row'),
        blocks: [
          makeBlock({ kind: 'field', fieldKey: 'project', label: '项目 / Project', colSpan: 4 }),
          makeBlock({ kind: 'field', fieldKey: 'assignedTo', label: '责任人 / Assignee', colSpan: 4 }),
          makeBlock({ kind: 'field', fieldKey: 'author', label: '提出人 / Author', colSpan: 4 }),
        ],
      });
      rows.push({
        id: uid('row'),
        blocks: [
          makeBlock({ kind: 'field', fieldKey: 'startDate', label: '发现日期 / Start', colSpan: 4 }),
          makeBlock({ kind: 'field', fieldKey: 'dueDate', label: '整改期限 / Due', colSpan: 4 }),
          makeBlock({ kind: 'field', fieldKey: 'closedOn', label: '关闭时间 / Closed', colSpan: 4 }),
        ],
      });
    }

    // Add scoped custom fields (3 per row on compact/standard, 2 per row on checklist)
    const cfPerRow = presetKey === 'checklist' ? 2 : 3;
    const cfSpan = Math.floor(12 / cfPerRow);
    for (let i = 0; i < nonAtt.length; i += cfPerRow) {
      const slice = nonAtt.slice(i, i + cfPerRow);
      rows.push({
        id: uid('row'),
        blocks: slice.map((cf) =>
          makeBlock({ kind: 'field', fieldKey: `cf_${cf.id}`, label: cf.name, colSpan: slice.length === 1 ? 12 : cfSpan })
        ),
      });
    }

    rows.push({
      id: uid('row'),
      blocks: [
        makeBlock({
          kind: 'field',
          fieldKey: 'description',
          label: '详细说明 / Description',
          colSpan: 12,
          bgColor: '#f8fafc',
        }),
      ],
    });

    const imgHeight = presetKey === 'compact' ? 150 : presetKey === 'checklist' ? 230 : 190;
    const photoSlots = [
      ...att.map((cf) => ({ key: `cf_${cf.id}`, label: cf.name })),
      { key: '__attachments', label: '其他附件图 / Attachments' },
    ];
    if (att.length > 0) {
      for (let i = 0; i < att.length; i += 2) {
        const pair = att.slice(i, i + 2);
        rows.push({
          id: uid('row'),
          blocks: pair.map((cf) =>
            makeBlock({
              kind: 'image',
              fieldKey: `cf_${cf.id}`,
              label: cf.name,
              colSpan: pair.length === 1 ? 12 : 6,
              imageHeightPx: imgHeight,
            })
          ),
        });
      }
    } else if (photoSlots.length > 0) {
      rows.push({
        id: uid('row'),
        blocks: [
          makeBlock({
            kind: 'image',
            fieldKey: '__attachments',
            label: '现场照片 / Attachments',
            colSpan: 12,
            imageHeightPx: imgHeight,
          }),
        ],
      });
    }

    if (presetKey === 'checklist') {
      rows.push({
        id: uid('row'),
        blocks: [
          makeBlock({ kind: 'journals', label: '处理记录 / History & Journals', colSpan: 12 }),
        ],
      });
      rows.push({
        id: uid('row'),
        blocks: [
          makeBlock({ kind: 'signature', label: '现场验收签字 / Inspection Sign-Off', colSpan: 12, bgColor: '#f8fafc' }),
        ],
      });
    }

    return {
      version: 1,
      name: presetKey === 'compact' ? '紧凑三列卡片' : presetKey === 'checklist' ? '一题一页检查单' : '标准双图对比',
      page: {
        orientation: 'portrait',
        showCover: true,
        showCoverSignature: true,
        showSummary: presetKey !== 'checklist',
        cardPageMode: presetKey === 'checklist' ? 'one-per-page' : 'flow',
        accentColor: '#1b365d',
      },
      cardHeader: { show: true, showBadges: true },
      cardRows: rows,
    };
  }

  function findBlockLocation(blockId) {
    for (let rIdx = 0; rIdx < designerState.layout.cardRows.length; rIdx++) {
      const row = designerState.layout.cardRows[rIdx];
      const bIdx = row.blocks.findIndex((b) => b.id === blockId);
      if (bIdx >= 0) return { row, rIdx, block: row.blocks[bIdx], bIdx };
    }
    return null;
  }

  function setEnabled(enabled) {
    designerState.enabled = enabled;
    const toggle = $d('useDesignerLayoutToggle');
    if (toggle) toggle.checked = enabled;
    const badge = $d('designerActiveBadge');
    if (badge) {
      badge.textContent = enabled ? '已启用设计器模板' : '未启用（使用默认模板）';
      badge.className = enabled ? 'matched-badge designer-on' : 'matched-badge';
    }
  }

  function notifyChanged(enableAuto = true, skipInspectorRerender = false) {
    designerState.hasUserCustomized = true;
    if (enableAuto && !designerState.enabled) {
      setEnabled(true);
    }
    renderCanvas();
    if (!skipInspectorRerender) {
      renderInspector();
    }
    designerState.onLayoutChange?.();
  }

  function appendBlockToRow(rowId, block) {
    const row = designerState.layout.cardRows.find((r) => r.id === rowId);
    if (!row) return;
    const sum = row.blocks.reduce((acc, b) => acc + b.colSpan, 0);
    if (sum + block.colSpan > 12) {
      const avail = Math.max(2, 12 - sum);
      if (sum < 12) {
        block.colSpan = avail;
      } else {
        // Rebalance evenly in this row
        const count = row.blocks.length + 1;
        const evenSpan = Math.max(2, Math.floor(12 / count));
        row.blocks.forEach((b) => { b.colSpan = evenSpan; });
        block.colSpan = 12 - evenSpan * row.blocks.length;
      }
    }
    row.blocks.push(block);
    designerState.selectedBlockId = block.id;
    notifyChanged();
  }

  function insertNewRowWithBlock(block, atIndex) {
    const newRow = { id: uid('row'), blocks: [{ ...block, colSpan: Math.min(12, block.colSpan || 12) }] };
    if (typeof atIndex === 'number' && atIndex >= 0 && atIndex <= designerState.layout.cardRows.length) {
      designerState.layout.cardRows.splice(atIndex, 0, newRow);
    } else {
      designerState.layout.cardRows.push(newRow);
    }
    designerState.selectedBlockId = newRow.blocks[0].id;
    notifyChanged();
  }

  function removeBlockFromRow(rowId, blockId) {
    const rowIdx = designerState.layout.cardRows.findIndex((r) => r.id === rowId);
    if (rowIdx < 0) return null;
    const row = designerState.layout.cardRows[rowIdx];
    const bIdx = row.blocks.findIndex((b) => b.id === blockId);
    if (bIdx < 0) return null;
    const [removed] = row.blocks.splice(bIdx, 1);
    if (row.blocks.length === 0) {
      designerState.layout.cardRows.splice(rowIdx, 1);
    }
    return removed;
  }

  function getSampleValueText(block) {
    const sample = designerState.sampleIssue;
    if (block.kind === 'image') {
      return '🖼️ [图片预览区域]';
    }
    if (block.kind === 'journals') return '📋 [时间线变更与历史备注]';
    if (block.kind === 'nonImageFiles') return '📎 [PDF/Excel 等非图片附件]';
    if (block.kind === 'signature') return '✍️ 检查人 / 复核人 / 批准签字栏';
    if (block.kind === 'text') return block.staticText || '自定义静态文本';
    if (!sample) return `示例值 (${block.fieldKey})`;

    const key = block.fieldKey || '';
    if (key === 'id') return `#${sample.id}`;
    if (key === 'project') return sample.project || '-';
    if (key === 'tracker') return sample.tracker || '-';
    if (key === 'status') return sample.status || '-';
    if (key === 'priority') return sample.priority || '-';
    if (key === 'subject') return sample.subject || '-';
    if (key === 'assignedTo') return sample.assignedTo || '-';
    if (key === 'startDate') return sample.startDate || '-';
    if (key === 'dueDate') return sample.dueDate || '-';
    if (key.startsWith('cf_')) return sample.customFields?.[key] || '(空)';
    return `(${key})`;
  }

  function renderPalette() {
    const container = $d('designerPalette');
    if (!container) return;

    const nonAttCfs = designerState.scopedCustomFields.filter((cf) => cf.field_format !== 'attachment');
    const attCfs = designerState.scopedCustomFields.filter((cf) => cf.field_format === 'attachment');

    const groups = [
      {
        title: '标准字段 / Standard',
        items: STANDARD_FIELDS.map((f) => ({ kind: 'field', fieldKey: f.key, label: f.label, colSpan: f.defaultSpan })),
      },
      {
        title: '自定义属性 / Custom Fields',
        items: nonAttCfs.map((cf) => ({ kind: 'field', fieldKey: `cf_${cf.id}`, label: cf.name, colSpan: 4 })),
      },
      {
        title: '图片槽位 / Photo Slots',
        items: [
          ...attCfs.map((cf) => ({ kind: 'image', fieldKey: `cf_${cf.id}`, label: cf.name, colSpan: 6, imageHeightPx: 190 })),
          { kind: 'image', fieldKey: '__attachments', label: '其他附件图 / Attachments', colSpan: 12, imageHeightPx: 190 },
        ],
      },
      {
        title: '功能区块 / Blocks',
        items: SPECIAL_BLOCKS.map((b) => ({ ...b, colSpan: b.defaultSpan })),
      },
    ];

    container.innerHTML = '';
    groups.forEach((grp) => {
      const sec = document.createElement('div');
      sec.className = 'palette-group';
      const h = document.createElement('div');
      h.className = 'palette-group-title';
      h.textContent = grp.title;
      sec.appendChild(h);

      if (grp.items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-cf-hint';
        empty.textContent = '无启用字段';
        sec.appendChild(empty);
      } else {
        grp.items.forEach((item) => {
          const chip = document.createElement('div');
          chip.className = 'palette-item';
          chip.draggable = true;
          const icon = item.kind === 'image' ? '🖼️' : item.kind === 'signature' ? '✍️' : item.kind === 'journals' ? '📋' : '▤';
          chip.innerHTML = `<span class="pi-label">${icon} ${escapeHtml(item.label)}</span><button type="button" class="pi-add" title="添加到画布新行">+</button>`;

          chip.addEventListener('dragstart', (ev) => {
            designerState.dragPayload = { type: 'palette', item };
            ev.dataTransfer.effectAllowed = 'copy';
            ev.dataTransfer.setData('text/plain', item.label);
          });

          chip.querySelector('.pi-add').addEventListener('click', (ev) => {
            ev.stopPropagation();
            insertNewRowWithBlock(makeBlock(item));
          });

          sec.appendChild(chip);
        });
      }
      container.appendChild(sec);
    });
  }

  function syncPageBarInputs() {
    const p = designerState.layout.page;
    const ch = designerState.layout.cardHeader;
    if ($d('dShowCover')) $d('dShowCover').checked = p.showCover;
    if ($d('dShowCoverSig')) $d('dShowCoverSig').checked = p.showCoverSignature;
    if ($d('dShowSummary')) $d('dShowSummary').checked = p.showSummary;
    if ($d('dCardPageMode')) $d('dCardPageMode').value = p.cardPageMode;
    if ($d('dOrientation')) $d('dOrientation').value = p.orientation;
    if ($d('dAccentColor')) $d('dAccentColor').value = p.accentColor || '#1b365d';
    if ($d('dShowCardHeader')) $d('dShowCardHeader').checked = ch.show;
    if ($d('dShowCardBadges')) $d('dShowCardBadges').checked = ch.showBadges;
  }

  function renderCanvas() {
    const canvas = $d('designerCanvas');
    if (!canvas) return;
    syncPageBarInputs();
    canvas.innerHTML = '';

    // Header preview
    if (designerState.layout.cardHeader.show) {
      const hdr = document.createElement('div');
      hdr.className = 'canvas-card-header';
      const s = designerState.sampleIssue;
      hdr.innerHTML = `
        <div><strong>#${s ? s.id : '934'}</strong> ${escapeHtml(s ? s.subject : '示例问题标题 / Sample Issue Subject')}</div>
        ${
          designerState.layout.cardHeader.showBadges
            ? `<div class="canvas-badges"><span class="tag">${escapeHtml(s?.tracker || 'Finding')}</span><span class="tag tag-info">${escapeHtml(s?.priority || 'D')}</span><span class="tag tag-ok">${escapeHtml(s?.status || 'Closed')}</span></div>`
            : ''
        }
      `;
      canvas.appendChild(hdr);
    }

    designerState.layout.cardRows.forEach((row, rIdx) => {
      const rowWrap = document.createElement('div');
      rowWrap.className = 'canvas-row-wrap';

      const rowBar = document.createElement('div');
      rowBar.className = 'canvas-row-bar';
      rowBar.innerHTML = `
        <span class="row-handle" draggable="true" title="拖拽整行调整顺序">⋮⋮ 第 ${rIdx + 1} 行</span>
        <div class="row-bar-btns">
          <button type="button" class="btn-mini" data-row-up="${rIdx}" ${rIdx === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="btn-mini" data-row-down="${rIdx}" ${rIdx === designerState.layout.cardRows.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="btn-mini btn-mini-del" data-row-del="${row.id}">删行</button>
        </div>
      `;

      rowBar.querySelector('.row-handle').addEventListener('dragstart', (ev) => {
        designerState.dragPayload = { type: 'row', rowId: row.id };
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', `row-${rIdx}`);
      });

      const grid = document.createElement('div');
      grid.className = 'canvas-row-grid';

      grid.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        grid.classList.add('drag-over');
      });
      grid.addEventListener('dragleave', () => {
        grid.classList.remove('drag-over');
      });
      grid.addEventListener('drop', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        grid.classList.remove('drag-over');
        const payload = designerState.dragPayload;
        designerState.dragPayload = null;
        if (!payload) return;

        if (payload.type === 'palette') {
          appendBlockToRow(row.id, makeBlock(payload.item));
        } else if (payload.type === 'block') {
          if (payload.rowId === row.id) return;
          const moved = removeBlockFromRow(payload.rowId, payload.blockId);
          if (moved) appendBlockToRow(row.id, moved);
        } else if (payload.type === 'row') {
          const fromIdx = designerState.layout.cardRows.findIndex((r) => r.id === payload.rowId);
          if (fromIdx >= 0 && fromIdx !== rIdx) {
            const [movedRow] = designerState.layout.cardRows.splice(fromIdx, 1);
            designerState.layout.cardRows.splice(rIdx, 0, movedRow);
            notifyChanged();
          }
        }
      });

      row.blocks.forEach((block, bIdx) => {
        const cell = document.createElement('div');
        cell.className = `canvas-block ${designerState.selectedBlockId === block.id ? 'selected' : ''} ${block.kind === 'image' ? 'is-image' : ''}`;
        cell.style.gridColumn = `span ${Math.min(12, Math.max(1, block.colSpan))}`;
        if (block.bgColor && block.bgColor !== '#ffffff') {
          cell.style.background = block.bgColor;
        }
        cell.draggable = true;

        const pct = Math.round((block.colSpan / 12) * 100);
        cell.innerHTML = `
          <div class="cb-head">
            <span class="cb-label">${escapeHtml(block.label || block.fieldKey || block.kind)}</span>
            <span class="cb-span">${block.colSpan}/12 (${pct}%)</span>
          </div>
          <div class="cb-preview" style="text-align:${block.align || 'left'};font-weight:${block.bold ? '700' : '400'};">
            ${escapeHtml(getSampleValueText(block))}
          </div>
        `;

        cell.addEventListener('click', (ev) => {
          ev.stopPropagation();
          designerState.selectedBlockId = block.id;
          renderCanvas();
          renderInspector();
        });

        cell.addEventListener('dragstart', (ev) => {
          ev.stopPropagation();
          designerState.dragPayload = { type: 'block', rowId: row.id, blockId: block.id };
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', block.id);
        });

        cell.addEventListener('dragover', (ev) => {
          if (designerState.dragPayload?.type === 'block') {
            ev.preventDefault();
            cell.classList.add('block-drop-target');
          }
        });
        cell.addEventListener('dragleave', () => cell.classList.remove('block-drop-target'));
        cell.addEventListener('drop', (ev) => {
          if (designerState.dragPayload?.type !== 'block') return;
          ev.preventDefault();
          ev.stopPropagation();
          cell.classList.remove('block-drop-target');
          const payload = designerState.dragPayload;
          designerState.dragPayload = null;
          if (payload.blockId === block.id) return;

          const moved = removeBlockFromRow(payload.rowId, payload.blockId);
          if (!moved) return;
          const targetRow = designerState.layout.cardRows.find((r) => r.id === row.id);
          if (!targetRow) return;
          const insertIdx = Math.min(bIdx, targetRow.blocks.length);
          targetRow.blocks.splice(insertIdx, 0, moved);
          designerState.selectedBlockId = moved.id;
          notifyChanged();
        });

        grid.appendChild(cell);
      });

      rowWrap.append(rowBar, grid);
      canvas.appendChild(rowWrap);
    });

    // Row actions wiring
    canvas.querySelectorAll('[data-row-up]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.rowUp);
        if (idx > 0) {
          const [r] = designerState.layout.cardRows.splice(idx, 1);
          designerState.layout.cardRows.splice(idx - 1, 0, r);
          notifyChanged();
        }
      });
    });
    canvas.querySelectorAll('[data-row-down]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.rowDown);
        if (idx < designerState.layout.cardRows.length - 1) {
          const [r] = designerState.layout.cardRows.splice(idx, 1);
          designerState.layout.cardRows.splice(idx + 1, 0, r);
          notifyChanged();
        }
      });
    });
    canvas.querySelectorAll('[data-row-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        designerState.layout.cardRows = designerState.layout.cardRows.filter((r) => r.id !== btn.dataset.rowDel);
        notifyChanged();
      });
    });

    // Bottom new-row dropzone
    const newRowZone = document.createElement('div');
    newRowZone.className = 'canvas-new-row-zone';
    newRowZone.textContent = '+ 将左侧字段或图片拖拽到此处新建一行';
    newRowZone.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      newRowZone.classList.add('drag-over');
    });
    newRowZone.addEventListener('dragleave', () => newRowZone.classList.remove('drag-over'));
    newRowZone.addEventListener('drop', (ev) => {
      ev.preventDefault();
      newRowZone.classList.remove('drag-over');
      const payload = designerState.dragPayload;
      designerState.dragPayload = null;
      if (!payload) return;
      if (payload.type === 'palette') {
        insertNewRowWithBlock(makeBlock(payload.item));
      } else if (payload.type === 'block') {
        const moved = removeBlockFromRow(payload.rowId, payload.blockId);
        if (moved) insertNewRowWithBlock(moved);
      }
    });
    canvas.appendChild(newRowZone);
  }

  function renderInspector() {
    const panel = $d('designerInspector');
    if (!panel) return;

    const loc = designerState.selectedBlockId ? findBlockLocation(designerState.selectedBlockId) : null;
    if (!loc) {
      panel.innerHTML = `
        <div class="inspector-title">区块属性 / Inspector</div>
        <div class="empty-cf-hint">点击画布中任意字段或图片块即可编辑其宽度、标签、对齐、字体与颜色；也可直接拖拽调整位置。</div>
      `;
      return;
    }

    const { row, rIdx, block, bIdx } = loc;
    panel.innerHTML = `
      <div class="inspector-title">区块属性 (${escapeHtml(block.kind)})</div>
      <div class="field">
        <label>显示标题 / Label</label>
        <input id="inspLabel" type="text" value="${escapeHtml(block.label || '')}" />
      </div>
      ${
        block.kind === 'field' || block.kind === 'text'
          ? `<label class="checkbox-line"><input id="inspShowLabel" type="checkbox" ${block.showLabel !== false ? 'checked' : ''} /><span>显示标签标题</span></label>`
          : ''
      }
      <div class="field">
        <label>列宽占比 / Width (12栅格)</label>
        <select id="inspSpan">
          <option value="3" ${block.colSpan === 3 ? 'selected' : ''}>3/12 (25% · 4列)</option>
          <option value="4" ${block.colSpan === 4 ? 'selected' : ''}>4/12 (33% · 3列)</option>
          <option value="6" ${block.colSpan === 6 ? 'selected' : ''}>6/12 (50% · 2列)</option>
          <option value="8" ${block.colSpan === 8 ? 'selected' : ''}>8/12 (67% · 2/3)</option>
          <option value="9" ${block.colSpan === 9 ? 'selected' : ''}>9/12 (75% · 3/4)</option>
          <option value="12" ${block.colSpan === 12 ? 'selected' : ''}>12/12 (100% · 整行)</option>
        </select>
      </div>
      <div class="field-row">
        <div class="field">
          <label>对齐 / Align</label>
          <select id="inspAlign">
            <option value="left" ${block.align === 'left' ? 'selected' : ''}>左对齐</option>
            <option value="center" ${block.align === 'center' ? 'selected' : ''}>居中</option>
            <option value="right" ${block.align === 'right' ? 'selected' : ''}>右对齐</option>
          </select>
        </div>
        <div class="field">
          <label>字号 / Size</label>
          <select id="inspSize">
            <option value="sm" ${block.fontSize === 'sm' ? 'selected' : ''}>小号</option>
            <option value="md" ${!block.fontSize || block.fontSize === 'md' ? 'selected' : ''}>标准</option>
            <option value="lg" ${block.fontSize === 'lg' ? 'selected' : ''}>大号</option>
          </select>
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>背景色 / Fill</label>
          <input id="inspBg" type="color" value="${escapeHtml(block.bgColor || '#ffffff')}" />
        </div>
        <div class="field" style="display:flex;align-items:flex-end;padding-bottom:6px;">
          <label class="checkbox-line" style="margin:0"><input id="inspBold" type="checkbox" ${block.bold ? 'checked' : ''} /><span>文本加粗</span></label>
        </div>
      </div>
      ${
        block.kind === 'image'
          ? `<div class="field">
              <label>图片框高度 (px)</label>
              <input id="inspImgHeight" type="number" min="80" max="480" step="10" value="${block.imageHeightPx || 190}" />
            </div>`
          : ''
      }
      ${
        block.kind === 'text'
          ? `<div class="field">
              <label>静态文本内容 / Text</label>
              <textarea id="inspStaticText" rows="3">${escapeHtml(block.staticText || '')}</textarea>
            </div>`
          : ''
      }
      <div class="insp-move-actions">
        <button id="inspLeft" type="button" class="btn btn-outline btn-sm" ${bIdx === 0 ? 'disabled' : ''}>← 左移</button>
        <button id="inspRight" type="button" class="btn btn-outline btn-sm" ${bIdx === row.blocks.length - 1 ? 'disabled' : ''}>右移 →</button>
        <button id="inspDelete" type="button" class="btn btn-danger-outline btn-sm">删除区块</button>
      </div>
    `;

    $d('inspLabel').addEventListener('input', (e) => {
      block.label = e.target.value;
      notifyChanged(true, true);
    });
    if ($d('inspShowLabel')) {
      $d('inspShowLabel').addEventListener('change', (e) => {
        block.showLabel = e.target.checked;
        notifyChanged(true, true);
      });
    }
    $d('inspSpan').addEventListener('change', (e) => {
      block.colSpan = Number(e.target.value);
      notifyChanged(true, true);
    });
    $d('inspAlign').addEventListener('change', (e) => {
      block.align = e.target.value;
      notifyChanged(true, true);
    });
    $d('inspSize').addEventListener('change', (e) => {
      block.fontSize = e.target.value;
      notifyChanged(true, true);
    });
    $d('inspBg').addEventListener('input', (e) => {
      block.bgColor = e.target.value;
      notifyChanged(true, true);
    });
    $d('inspBold').addEventListener('change', (e) => {
      block.bold = e.target.checked;
      notifyChanged(true, true);
    });
    if ($d('inspImgHeight')) {
      $d('inspImgHeight').addEventListener('change', (e) => {
        block.imageHeightPx = Number(e.target.value) || 190;
        notifyChanged(true, true);
      });
    }
    if ($d('inspStaticText')) {
      $d('inspStaticText').addEventListener('input', (e) => {
        block.staticText = e.target.value;
        notifyChanged(true, true);
      });
    }
    $d('inspLeft').addEventListener('click', () => {
      if (bIdx > 0) {
        const [item] = row.blocks.splice(bIdx, 1);
        row.blocks.splice(bIdx - 1, 0, item);
        notifyChanged();
      }
    });
    $d('inspRight').addEventListener('click', () => {
      if (bIdx < row.blocks.length - 1) {
        const [item] = row.blocks.splice(bIdx, 1);
        row.blocks.splice(bIdx + 1, 0, item);
        notifyChanged();
      }
    });
    $d('inspDelete').addEventListener('click', () => {
      removeBlockFromRow(row.id, block.id);
      designerState.selectedBlockId = null;
      notifyChanged();
    });
  }

  function bindToolbar() {
    $d('useDesignerLayoutToggle')?.addEventListener('change', (e) => {
      setEnabled(e.target.checked);
      designerState.onLayoutChange?.();
    });

    document.querySelectorAll('[data-starter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        designerState.layout = buildStarterLayout(btn.dataset.starter);
        designerState.selectedBlockId = null;
        setEnabled(true);
        notifyChanged();
      });
    });

    $d('btnDesignerAddRow')?.addEventListener('click', () => {
      insertNewRowWithBlock(makeBlock({ kind: 'text', label: '备注', colSpan: 12, staticText: '说明文本 / Remarks' }));
    });

    $d('btnDesignerExportJson')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(designerState.layout, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `report-template-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    $d('btnDesignerImportJson')?.addEventListener('click', () => {
      $d('designerImportFile').click();
    });
    $d('designerImportFile')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.cardRows)) {
          throw new Error('无效的模板 JSON 格式');
        }
        designerState.layout = parsed;
        designerState.selectedBlockId = null;
        setEnabled(true);
        notifyChanged();
      } catch (err) {
        alert(`导入失败: ${err.message}`);
      } finally {
        e.target.value = '';
      }
    });

    $d('btnDesignerSavePreset')?.addEventListener('click', () => {
      setEnabled(true);
      designerState.onSavePreset?.();
    });

    $d('btnDesignerPreview')?.addEventListener('click', () => {
      setEnabled(true);
      designerState.onPreviewLayout?.();
    });

    // Page config bindings
    const pageBind = (id, fn) => {
      $d(id)?.addEventListener('change', (e) => {
        fn(e.target);
        notifyChanged();
      });
    };
    pageBind('dShowCover', (el) => { designerState.layout.page.showCover = el.checked; });
    pageBind('dShowCoverSig', (el) => { designerState.layout.page.showCoverSignature = el.checked; });
    pageBind('dShowSummary', (el) => { designerState.layout.page.showSummary = el.checked; });
    pageBind('dCardPageMode', (el) => { designerState.layout.page.cardPageMode = el.value; });
    pageBind('dOrientation', (el) => { designerState.layout.page.orientation = el.value; });
    pageBind('dAccentColor', (el) => { designerState.layout.page.accentColor = el.value; });
    pageBind('dShowCardHeader', (el) => { designerState.layout.cardHeader.show = el.checked; });
    pageBind('dShowCardBadges', (el) => { designerState.layout.cardHeader.showBadges = el.checked; });
  }

  window.TemplateDesigner = {
    init(callbacks) {
      designerState.onLayoutChange = callbacks.onLayoutChange;
      designerState.onSavePreset = callbacks.onSavePreset;
      designerState.onPreviewLayout = callbacks.onPreviewLayout;
      bindToolbar();
    },
    setScopedCustomFields(fields, resetStarterIfUnmodified = true) {
      designerState.scopedCustomFields = fields || [];
      renderPalette();
      if (resetStarterIfUnmodified && !designerState.hasUserCustomized) {
        designerState.layout = buildStarterLayout('standard');
        renderCanvas();
        renderInspector();
      }
    },
    setSampleIssue(issue) {
      designerState.sampleIssue = issue || null;
      renderCanvas();
    },
    loadTemplateLayout(layout) {
      if (layout && layout.version === 1) {
        designerState.layout = JSON.parse(JSON.stringify(layout));
        designerState.hasUserCustomized = true;
        designerState.selectedBlockId = null;
        setEnabled(true);
      } else {
        designerState.hasUserCustomized = false;
        designerState.layout = buildStarterLayout('standard');
        setEnabled(false);
      }
      renderCanvas();
      renderInspector();
    },
    getTemplateLayoutIfEnabled() {
      return designerState.enabled ? JSON.parse(JSON.stringify(designerState.layout)) : undefined;
    },
    isEnabled() {
      return designerState.enabled;
    },
  };
})();
