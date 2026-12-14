"""Streamlit 界面入口。运行：py -m streamlit run src/app.py"""
from __future__ import annotations

import sys
import time
from pathlib import Path
from typing import Any, Dict, List

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import streamlit as st

from src.agent import TextileLiteratureAgent
from src.clients.llm import ConsentRequired, LLMError
from src.clients.openalex import RetrievalError
from src.clients.pdf import PDFParseError
from src.config import Settings
from src.models import KnowledgeCard, SearchQuery
from src.services.export import ExportError, export_obsidian
from src.utils import hash_password, now_iso, verify_password

st.set_page_config(page_title="纺织文献综述与研究空白发现智能体", layout="wide")


def init_state() -> None:
    if "settings" not in st.session_state:
        settings = Settings.load()
        settings.ensure_dirs()
        st.session_state.settings = settings
    settings: Settings = st.session_state.settings
    if "agent" not in st.session_state:
        db = st.session_state.get("db")
        st.session_state.agent = TextileLiteratureAgent(settings, db)
    if "authenticated" not in st.session_state:
        st.session_state.authenticated = False
    if "user" not in st.session_state:
        st.session_state.user = ""
    if "consent" not in st.session_state:
        st.session_state.consent = False
    if "login_attempts" not in st.session_state:
        st.session_state.login_attempts = []


def ensure_admin() -> None:
    settings: Settings = st.session_state.settings
    db = st.session_state.agent.db
    if not db.get_user(settings.admin_username):
        db.create_user(settings.admin_username, hash_password(settings.admin_password), "admin")


def login_page() -> None:
    st.title("登录")
    st.caption("首次使用将按 .env 中的 ADMIN_USERNAME / ADMIN_PASSWORD 创建管理员账号。")
    with st.form("login"):
        username = st.text_input("用户名")
        password = st.text_input("密码", type="password")
        submitted = st.form_submit_button("登录")
    if not submitted:
        return
    now = time.time()
    attempts = [item for item in st.session_state.login_attempts if now - item < 300]
    if len(attempts) >= 5:
        st.error("登录尝试过多，请 5 分钟后重试。")
        return
    user = st.session_state.agent.db.get_user(username)
    if user and verify_password(password, user["password_hash"]):
        st.session_state.authenticated = True
        st.session_state.user = username
        st.session_state.login_attempts = []
        st.rerun()
    st.session_state.login_attempts = attempts + [now]
    st.error("用户名或密码错误。")


def page_search() -> None:
    st.header("文献检索与筛选")
    settings: Settings = st.session_state.settings
    agent: TextileLiteratureAgent = st.session_state.agent
    topic = st.text_input("研究主题", value=settings.default_topic, key="search_topic")

    col1, col2 = st.columns(2)
    with col1:
        must = st.text_area("必须包含（逗号分隔，支持 title:/author:/doi:/journal:）", "")
        should = st.text_area("任一包含（OR，逗号分隔）", "")
        must_not = st.text_area("排除（NOT，逗号分隔）", "")
    with col2:
        current_year = 2026
        year_from = st.number_input("起始年份", 1990, current_year, current_year - 5)
        year_to = st.number_input("结束年份", 1990, current_year, current_year)
        doc_type = st.selectbox("文献类型", ["不限", "article", "review", "proceedings-article"])
        open_access = st.checkbox("仅开放获取", value=False)
        sort = st.selectbox("排序", ["relevance", "year"])
        page_size = st.number_input("每页数量", 10, 200, min(50, settings.openalex_page_size))

    if st.button("检索", type="primary"):
        query = SearchQuery(
            topic=topic,
            must=[item.strip() for item in must.split(",") if item.strip()],
            should=[item.strip() for item in should.split(",") if item.strip()],
            must_not=[item.strip() for item in must_not.split(",") if item.strip()],
            year_from=int(year_from), year_to=int(year_to),
            types=[doc_type] if doc_type != "不限" else [],
            open_access_only=open_access, sort=sort, page_size=int(page_size),
        )
        with st.spinner("正在检索并筛查主题…"):
            try:
                papers, notes = agent.search_literature(query, st.session_state.user)
            except RetrievalError as exc:
                st.error(str(exc))
                return
        st.success(f"检索完成：{len(papers)} 篇；已入库 {sum(p.status == '已入库' for p in papers)} 篇。")
        for note in notes[:30]:
            st.caption(f"- {note}")
        if papers:
            st.dataframe([{
                "题名": paper.title, "年份": paper.year, "期刊": paper.journal,
                "相关度": paper.relevance_score, "筛查": paper.relevance_label,
                "状态": paper.status, "DOI": paper.doi,
            } for paper in papers], use_container_width=True)
    st.info("检索条件已保存；网络失败时条件与已有结果不会丢失，可重试或改用本地 PDF 上传。")


def page_library() -> None:
    st.header("文献管理与单篇解读")
    agent: TextileLiteratureAgent = st.session_state.agent
    st.checkbox("我授权将所选论文内容发送给外部 AI 服务", key="consent")

    uploads = st.file_uploader("上传 PDF（单次最多 %d 篇）" % st.session_state.settings.pdf_batch_limit,
                               type=["pdf"], accept_multiple_files=True)
    topic = st.text_input("文献所属主题", value=st.session_state.settings.default_topic, key="lib_topic")
    if uploads and st.button("解析并导入"):
        paths: List[str] = []
        upload_dir = st.session_state.settings.data_dir / "uploads"
        upload_dir.mkdir(parents=True, exist_ok=True)
        for upload in uploads:
            path = upload_dir / f"{now_iso().replace(':', '')}_{upload.name}"
            path.write_bytes(upload.getbuffer())
            paths.append(str(path))
        with st.spinner(f"正在解析 {len(paths)} 篇 PDF…"):
            try:
                papers, notes = agent.import_pdfs(paths, topic, st.session_state.user)
            except PDFParseError as exc:
                st.error(str(exc))
                return
        st.success(f"完成 {len(papers)}/{len(paths)} 篇。")
        st.progress(len(papers) / len(paths))
        for note in notes[:30]:
            st.caption(f"- {note}")

    papers = agent.db.list_papers()
    st.subheader(f"文献列表（{len(papers)}）")
    if not papers:
        st.info("尚无文献，请先检索或上传 PDF。")
        return
    for paper in papers:
        with st.expander(f"[{paper.status}] {paper.title}"):
            st.write(f"作者：{', '.join(paper.authors) or '未提及'}　年份：{paper.year or '未提及'}　期刊：{paper.journal or '未提及'}")
            st.write(f"DOI：{paper.doi or '未提及'}　主题：{paper.theme or '未指定'}　相关度：{paper.relevance_score}")
            st.text_area("摘要（原文）", paper.abstract or "未提及", key=f"abs_{paper.paper_id}", height=100)
            focus = st.text_input("本次解读关注问题（可选）", key=f"focus_{paper.paper_id}")
            if st.button("生成/查看 AI 解读", key=f"interp_{paper.paper_id}"):
                try:
                    result = agent.interpret_paper(paper.paper_id, focus,
                                                   consent=st.session_state.consent,
                                                   user_id=st.session_state.user)
                    st.json(result)
                except (ConsentRequired, LLMError) as exc:
                    st.error(str(exc))


def _paper_options(papers: List[Any]) -> List[str]:
    return [paper.paper_id for paper in papers]


def _format_paper(papers: List[Any], paper_id: str) -> str:
    return next((paper.title for paper in papers if paper.paper_id == paper_id), paper_id)


def select_papers(agent: TextileLiteratureAgent, label: str = "选择文献（2-10 篇）") -> List[str]:
    papers = [paper for paper in agent.db.list_papers() if paper.status != "待确认"]
    if not papers:
        st.info("暂无可用文献。")
        return []
    selected = st.multiselect(label, _paper_options(papers),
                              format_func=lambda pid: _format_paper(papers, pid))
    if len(selected) > 10:
        st.warning("单次最多 10 篇，已取前 10 篇。")
        selected = selected[:10]
    return selected


def page_clustering() -> None:
    st.header("主题聚类与多篇对比")
    agent: TextileLiteratureAgent = st.session_state.agent
    st.checkbox("我授权将所选论文内容发送给外部 AI 服务", key="consent_cluster")
    topics = sorted({paper.theme for paper in agent.db.list_papers() if paper.theme})
    topic = st.selectbox("主题", topics or [st.session_state.settings.default_topic])
    if st.button("执行主题聚类", type="primary") and topics:
        clusters = agent.cluster_topic(topic, st.session_state.user)
        st.success(f"形成 {len(clusters)} 个主题簇。")
        for cluster in clusters:
            with st.expander(f"{cluster.label}（{len(cluster.paper_ids)} 篇）"):
                st.write(cluster.rationale)
                st.write("代表文献：" + "；".join(cluster.representative_papers))
                if cluster.outlier_paper_ids:
                    st.warning("离群点：" + "、".join(cluster.outlier_paper_ids))

    selected = select_papers(agent)
    if selected and st.button("生成比较矩阵", type="primary"):
        if len(selected) < 2:
            st.warning("至少需要两项独立研究。")
            return
        with st.spinner("正在比较…"):
            matrix, notes = agent.compare_papers(topic, selected,
                                                 consent=st.session_state.consent_cluster,
                                                 user_id=st.session_state.user)
        for note in notes:
            st.caption(f"- {note}")
        st.caption(f"生成模式：{matrix.mode}")
        st.dataframe(matrix.cells, use_container_width=True)
        for title, values in (("共识", matrix.consensus), ("分歧", matrix.disagreements), ("趋势", matrix.trends)):
            st.subheader(title)
            for value in values:
                st.write(f"- {value}")


def page_gaps() -> None:
    st.header("研究空白识别与优先级评估")
    agent: TextileLiteratureAgent = st.session_state.agent
    st.checkbox("我授权将所选论文内容发送给外部 AI 服务", key="consent_gap")
    topics = sorted({paper.theme for paper in agent.db.list_papers() if paper.theme})
    topic = st.selectbox("主题", topics or [st.session_state.settings.default_topic], key="gap_topic")
    selected = select_papers(agent, "纳入空白分析的文献（2-10 篇）")
    if st.button("识别研究空白", type="primary") and selected:
        if len(selected) < 2:
            st.warning("至少需要两项独立研究，否则仅提供研究线索。")
            return
        with st.spinner("正在分析证据链…"):
            result = agent.find_gaps(topic, selected, consent=st.session_state.consent_gap,
                                     user_id=st.session_state.user)
        st.caption(f"生成模式：{result.mode}；候选 {len(result.candidates)} 项")
        for note in result.notes:
            st.warning(note)
        for gap in result.candidates:
            with st.expander(f"[{gap.priority_level} {gap.priority_score}] {gap.question}"):
                st.write(f"核验状态：{gap.human_status}　类型：{gap.type}")
                st.write(f"共识强度：{gap.consensus_strength}　证据等级：{gap.evidence_level}")
                st.write(f"检索范围：{gap.search_scope}")
                st.write(f"验证建议：{gap.verification_suggestion}")
                for evidence in gap.support_evidence[:5]:
                    st.caption(f"支持：{evidence.get('title', '')} {evidence.get('locator', '')} — {evidence.get('quote', '')}")
                for evidence in gap.counter_evidence[:5]:
                    st.caption(f"反向：{evidence.get('title', '')} {evidence.get('locator', '')} — {evidence.get('quote', '')}")
                if st.button("标记为已人工核验", key=f"verify_{gap.gap_id}"):
                    agent.db.set_gap_status(gap.gap_id, "已人工核验")
                    st.success("已更新核验状态。")
                    st.rerun()


def page_review() -> None:
    st.header("综述生成与报告导出")
    agent: TextileLiteratureAgent = st.session_state.agent
    st.checkbox("我授权将所选论文内容发送给外部 AI 服务", key="consent_review")
    topics = sorted({paper.theme for paper in agent.db.list_papers() if paper.theme})
    topic = st.selectbox("主题", topics or [st.session_state.settings.default_topic], key="review_topic")
    selected = select_papers(agent, "纳入综述的文献")
    style = st.selectbox("引用格式", ["GB/T 7714", "APA", "BibTeX"])
    if st.button("生成综述素材并导出", type="primary") and selected:
        with st.spinner("正在生成综述素材…"):
            package, notes = agent.build_review(topic, selected, style=style,
                                                consent=st.session_state.consent_review,
                                                user_id=st.session_state.user)
        st.caption(f"生成模式：{package.mode}")
        for section, text in package.sections.items():
            st.subheader(section)
            st.write(text)
        st.subheader("参考文献")
        for citation in package.citations:
            st.caption(f"{citation.key} {citation.title} ({citation.year}) {citation.journal}")
        for note in notes:
            st.caption(f"- {note}")
        export_dir = st.session_state.settings.data_dir / "exports"
        for path in sorted(export_dir.glob("*")):
            if path.suffix.lower() in {".md", ".docx", ".csv"}:
                with open(path, "rb") as handle:
                    st.download_button(f"下载 {path.name}", handle.read(), file_name=path.name)


def page_knowledge() -> None:
    st.header("科研知识库")
    agent: TextileLiteratureAgent = st.session_state.agent
    with st.form("new_card"):
        title = st.text_input("标题")
        card_type = st.selectbox("类型", ["主题归纳", "方法", "研究空白", "个人笔记"])
        content = st.text_area("内容")
        source = st.text_input("来源（文献题名或 DOI）")
        locator = st.text_input("证据位置（页码/章节）")
        tags = st.text_input("标签（逗号分隔）")
        if st.form_submit_button("保存知识卡") and title:
            card = KnowledgeCard(
                card_id="card-" + str(int(time.time() * 1000)),
                title=title, type=card_type, content=content,
                tags=[tag.strip() for tag in tags.split(",") if tag.strip()],
                source=source, evidence_locator=locator,
            )
            agent.db.save_card(card)
            st.success("已保存（正式数据保存在 SQLite）。")
    cards = agent.db.list_cards()
    st.subheader(f"知识卡（{len(cards)}）")
    for card in cards:
        with st.expander(f"[{card.type}] {card.title}"):
            st.write(card.content)
            st.caption(f"来源：{card.source}　证据：{card.evidence_locator}　核验：{card.verification_status}")
            if st.button("删除", key=f"del_{card.card_id}"):
                agent.db.delete_card(card.card_id)
                st.rerun()
    if st.button("导出为 Obsidian Markdown"):
        try:
            paths = export_obsidian(cards, st.session_state.settings.data_dir / "obsidian")
            st.success(f"导出 {len(paths)} 个文件（不覆盖同名笔记）。")
        except ExportError as exc:
            st.error(str(exc))


def page_system() -> None:
    st.header("系统与预算")
    settings: Settings = st.session_state.settings
    agent: TextileLiteratureAgent = st.session_state.agent
    st.json(settings.public_summary())
    for warning in settings.validate():
        st.warning(warning)
    budget = agent.db.budget_state()
    st.write(f"已预留：{budget['reserved']:.4f} 元；已花费：{budget['spent']:.4f} 元；上限：{settings.ai_budget_cny} 元")
    st.subheader("最近任务")
    with agent.db.connect() as connection:
        rows = connection.execute(
            "SELECT task_id, module, status, started_at, finished_at, error FROM tasks ORDER BY started_at DESC LIMIT 30"
        ).fetchall()
    st.dataframe([dict(row) for row in rows], use_container_width=True)
    st.subheader("账号")
    st.dataframe(agent.db.list_users(), use_container_width=True)


def main() -> None:
    init_state()
    ensure_admin()
    if not st.session_state.authenticated:
        login_page()
        return
    settings: Settings = st.session_state.settings
    st.sidebar.title(settings.app_title)
    st.sidebar.caption(f"用户：{st.session_state.user}")
    page = st.sidebar.radio("功能导航", [
        "文献检索与筛选", "文献管理与解读", "主题聚类与对比",
        "研究空白识别", "综述生成与导出", "知识库", "系统与预算",
    ])
    st.sidebar.caption("所有 AI 输出默认待人工核验；导出保留核验状态。")
    pages = {
        "文献检索与筛选": page_search, "文献管理与解读": page_library,
        "主题聚类与对比": page_clustering, "研究空白识别": page_gaps,
        "综述生成与导出": page_review, "知识库": page_knowledge,
        "系统与预算": page_system,
    }
    pages[page]()


if __name__ == "__main__":
    main()
