from __future__ import annotations

from sqlalchemy import ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampSyncMixin, new_uuid


class MindMapBoard(Base, TimestampSyncMixin):
    """Unified Hybrid Mind Studio board storing React Flow graph JSON and Excalidraw whiteboard JSON."""

    __tablename__ = "mind_map_boards"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(180), default="Story Mind Studio", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    board_tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    graph_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    whiteboard_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)


class MindMapSketch(Base, TimestampSyncMixin):
    """Per-node Excalidraw scene payload + inline SVG preview attached to a MindMapBoard SketchNode."""

    __tablename__ = "mind_map_sketches"
    __table_args__ = (
        Index("ix_mind_map_sketches_board_node", "board_id", "node_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    board_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("mind_map_boards.id", ondelete="CASCADE"), nullable=False, index=True
    )
    node_id: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), default="Quick Sketch", nullable=False)
    scene_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    svg_preview: Mapped[str] = mapped_column(Text, default="", nullable=False)
