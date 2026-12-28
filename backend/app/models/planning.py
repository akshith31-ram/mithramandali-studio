from __future__ import annotations

from sqlalchemy import Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampSyncMixin, new_uuid


class MindMap(Base, TimestampSyncMixin):
    __tablename__ = "mind_maps"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    viewport_x: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    viewport_y: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    viewport_zoom: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)


class MindMapNode(Base, TimestampSyncMixin):
    __tablename__ = "mind_map_nodes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    mind_map_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("mind_maps.id", ondelete="CASCADE"), nullable=False, index=True
    )
    category: Mapped[str] = mapped_column(String(60), default="Main idea", nullable=False)
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    pos_x: Mapped[float] = mapped_column(Float, default=120.0, nullable=False)
    pos_y: Mapped[float] = mapped_column(Float, default=120.0, nullable=False)
    linked_entity_type: Mapped[str] = mapped_column(String(50), default="", nullable=False)
    linked_entity_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)


class MindMapEdge(Base, TimestampSyncMixin):
    __tablename__ = "mind_map_edges"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    mind_map_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("mind_maps.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source_node_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("mind_map_nodes.id", ondelete="CASCADE"), nullable=False
    )
    target_node_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("mind_map_nodes.id", ondelete="CASCADE"), nullable=False
    )
    label: Mapped[str] = mapped_column(String(120), default="", nullable=False)


class Act(Base, TimestampSyncMixin):
    __tablename__ = "acts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    target_pct: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class Sequence(Base, TimestampSyncMixin):
    __tablename__ = "sequences"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    act_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("acts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    goal: Mapped[str] = mapped_column(Text, default="", nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#5A8FD1", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class Beat(Base, TimestampSyncMixin):
    __tablename__ = "beats"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    act_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("acts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sequence_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("sequences.id", ondelete="SET NULL"), nullable=True
    )
    thread_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("plot_threads.id", ondelete="SET NULL"), nullable=True, index=True
    )
    beat_type: Mapped[str] = mapped_column(String(40), default="beat", nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    characters_involved: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    story_purpose: Mapped[str] = mapped_column(Text, default="", nullable=False)
    emotional_tone: Mapped[str] = mapped_column(String(100), default="", nullable=False)
    tension_level: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    value_shift: Mapped[str] = mapped_column(String(24), default="+ -> -", nullable=False)
    conflict: Mapped[str] = mapped_column(Text, default="", nullable=False)
    important_visual: Mapped[str] = mapped_column(Text, default="", nullable=False)
    int_ext: Mapped[str] = mapped_column(String(20), default="INT.", nullable=False)
    time_of_day: Mapped[str] = mapped_column(String(40), default="DAY", nullable=False)
    location_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("world_items.id", ondelete="SET NULL"), nullable=True
    )
    location_label: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    character_ids_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    estimated_duration_sec: Mapped[int] = mapped_column(Integer, default=45, nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(40), default="Planned", nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    tags: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    linked_scene_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
