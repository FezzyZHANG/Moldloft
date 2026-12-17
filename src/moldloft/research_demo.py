"""Small synthetic station study for the disposable workbench demo."""


def seed_research(store):
    def ticket(key, title, group, status="open"):
        return dict(op="ticket_create", temp_id="new:" + key,
                    fields=dict(title=title, group_name=group, status=status))

    def note(key, kind, state, title, body, *links):
        return dict(op="note_create", id=key, fields=dict(kind=kind, state=state, title=title, body=body,
                    links=[dict(relation=rel, target_type="ticket" if dest.startswith("new:") else "note",
                                target_id=dest) for rel, dest in links]))

    store.rename_graph("default", "气象站预测 · 模拟研究")
    store.mutate([
        ticket("run", "复算实验 A 的误差", "实验记录", "done"),
        ticket("archive", "归档已有站点结果", "实验记录"),
        ticket("figure", "复核图 2 的跨站说明", "论文修订"),
        ticket("abstract", "更新摘要中的适用范围", "论文修订"),
        dict(op="edge_add", blocker_id="new:run", blocked_id="new:archive"),
        dict(op="edge_add", blocker_id="new:figure", blocked_id="new:abstract"),
        note("n-question", "question", "open", "校正能迁移到新站吗？",
             "这是合成数据。研究目标是从未参与训练的站点。打开待审提案，可体验前提变化的影响。"),
        note("n-a", "evidence", "recorded", "实验 A 的误差降低 84.1%",
             "模拟数据来自 24 个站点。最后 4 个站点的 24 条测试记录上，平均绝对误差从 1.4993 降至 0.2385 °C。",
             ("relates", "new:run"), ("supports", "n-local"), ("supports", "n-reason")),
        note("n-local", "claim", "supported", "已有站点的预测得到改善",
             "这个判断只覆盖实验 A 的站点和测试时段。"),
        note("n-split", "assumption", "adopted", "训练站与测试站互不重合",
             "初稿采用了这一前提。请对照站点审计，决定是否保留。", ("assumes", "n-reason")),
        note("n-reason", "inference", "accepted", "将实验 A 的表现外推到新站",
             "若测试站点从未参与训练，实验 A 可用于评价新站。这个解释依赖站点互斥的前提。",
             ("supports", "n-transfer")),
        note("n-transfer", "claim", "supported", "校正也能改善新站的预测",
             "初稿将提升推广到了没有本站历史的新站。图 2 和摘要采用了这个判断。",
             ("assumes", "new:figure"), ("relates", "n-question")),
    ])
    # These observations arrive later. A new supporting result and counterevidence
    # have different review actions, neither of which changes a ticket's status.
    store.mutate([
        note("n-audit", "evidence", "recorded", "4 个测试站均参与了训练",
             "训练日期和测试日期不同，但 21 至 24 号站在训练集中均有历史记录。实验 A 无法单独验证新站表现。",
             ("challenges", "n-split"), ("challenges", "n-transfer")),
        note("n-followup", "evidence", "recorded", "逐站复算也观察到改善",
             "模拟复算中，4 个已有站点的平均绝对误差均下降。复算沿用了实验 A 的数据，不能算作独立重复实验。",
             ("supports", "n-local")),
    ])
    store.submit_proposal(
        [dict(op="note_update", note_id="n-split", fields=dict(state="refuted"))],
        base_revision=store.revision(), summary="根据站点审计否定互斥前提",
        rationale="站点重合影响跨站论证。保留实验 A 的原始观察和已有站点结论。"
                  "应用后检查图 2 和摘要的复核标记，或从命题新建验证工单。",
        source="demo",
    )
