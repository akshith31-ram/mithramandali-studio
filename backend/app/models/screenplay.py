from __future__ import annotations

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampSyncMixin, new_uuid


class Scene(Base, TimestampSyncMixin):
    __tablename__ = "scenes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    scene_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    scene_title: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    slugline: Mapped[str] = mapped_column(String(240), default="INT. LOCATION - DAY", nullable=False)
    int_ext: Mapped[str] = mapped_column(String(20), default="INT.", nullable=False)
    location_text: Mapped[str] = mapped_column(String(160), default="LOCATION", nullable=False)
    time_of_day: Mapped[str] = mapped_column(String(40), default="DAY", nullable=False)
    act_label: Mapped[str] = mapped_column(String(80), default="Act 1", nullable=False)
    sequence_label: Mapped[str] = mapped_column(String(100), default="", nullable=False)
    chapter_label: Mapped[str] = mapped_column(String(100), default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(40), default="Draft", nullable=False)
    estimated_duration_sec: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    tags: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tiptap_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    beat_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("beats.id", ondelete="SET NULL"), nullable=True, index=True
    )
    location_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("world_items.id", ondelete="SET NULL"), nullable=True
    )

    elements: Mapped[list["SceneElement"]] = relationship(
        back_populates="scene", cascade="all, delete-orphan", order_by="SceneElement.sort_order"
    )


class SceneElement(Base, TimestampSyncMixin):
    __tablename__ = "scene_elements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    scene_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    element_type: Mapped[str] = mapped_column(
        String(30), default="action", nullable=False
    )  # scene_heading | action | character | dialogue | parenthetical | transition | vo | os
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    extension: Mapped[str] = mapped_column(String(20), default="", nullable=False)  # "", "V.O.", "O.S.", "CONT'D"
    dual_group: Mapped[str | None] = mapped_column(String(36), nullable=True)
    character_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("characters.id", ondelete="SET NULL"), nullable=True
    )
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    audio_start_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    audio_end_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)

    scene: Mapped["Scene"] = relationship(back_populates="elements")


class SceneCharacterLink(Base, TimestampSyncMixin):
    __tablename__ = "scene_character_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    scene_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    character_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )


class ScreenplaySnapshot(Base, TimestampSyncMixin):
    __tablename__ = "screenplay_snapshots"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    scene_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="SET NULL"), nullable=True, index=True
    )
    label: Mapped[str] = mapped_column(String(200), default="Manual Snapshot", nullable=False)
    fountain_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tiptap_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
