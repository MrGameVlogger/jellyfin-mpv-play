using System.Drawing;
using System.Windows.Forms;

namespace JellyfinMpvPlay.Tray;

/// <summary>
/// Fully owns tray-menu painting. On Windows 11 the base renderer draws the
/// hovered row as a system-accent flood (bright blue) regardless of the
/// ProfessionalColorTable, which buried the label. Nothing here calls base for
/// backgrounds, text, separators or borders, so the palette is exactly ours:
/// dark surfaces, brand accent selection, readable text in every state.
/// </summary>
internal sealed class DarkMenuRenderer : ToolStripProfessionalRenderer
{
    private static readonly Color Bg = Color.FromArgb(0x2D, 0x2D, 0x2D);
    private static readonly Color Border = Color.FromArgb(0x45, 0x45, 0x45);
    private static readonly Color Accent = Color.FromArgb(0xCC, 0x66, 0x00);
    private static readonly Color TextNormal = Color.FromArgb(0xE0, 0xE0, 0xE0);
    private static readonly Color TextDisabled = Color.FromArgb(0x8A, 0x8A, 0x8A);

    public DarkMenuRenderer() : base(new DarkMenuColorTable()) { }

    protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e)
    {
        using var brush = new SolidBrush(Bg);
        e.Graphics.FillRectangle(brush, e.AffectedBounds);
    }

    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
    {
        var rect = new Rectangle(Point.Empty, e.Item.Size);
        Color fill = e.Item.Selected && e.Item.Enabled ? Accent : Bg;
        using var brush = new SolidBrush(fill);
        e.Graphics.FillRectangle(brush, rect);
    }

    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
    {
        e.TextColor = !e.Item.Enabled ? TextDisabled
            : e.Item.Selected ? Color.White
            : TextNormal;
        base.OnRenderItemText(e);
    }

    protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e)
    {
        // The item's Image already conveys the checked state; the native check
        // glyph clips at display scaling and would paint over it. Checked is
        // still set on the item, so UIA/screen readers keep the toggle state.
    }

    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
    {
        int y = e.Item.Height / 2;
        using var pen = new Pen(Border);
        e.Graphics.DrawLine(pen, 8, y, e.Item.Width - 8, y);
    }

    protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
    {
        using var pen = new Pen(Border);
        e.Graphics.DrawRectangle(pen, 0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
    }
}
