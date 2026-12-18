using System.Drawing;
using System.Windows.Forms;

namespace JellyfinMpvPlay.Tray;

/// <summary>
/// Dark palette for the tray context menu. WinForms ToolStrip menus are
/// owner-drawn and follow neither ThemeMode nor the Windows app theme, so the
/// renderer gets explicit colors when the system runs dark. Selection uses the
/// brand accent like the WPF windows.
/// </summary>
internal sealed class DarkMenuColorTable : ProfessionalColorTable
{
    private static readonly Color Bg = Color.FromArgb(0x2D, 0x2D, 0x2D);
    private static readonly Color Surface = Color.FromArgb(0x38, 0x38, 0x38);
    private static readonly Color Border = Color.FromArgb(0x45, 0x45, 0x45);
    private static readonly Color Accent = Color.FromArgb(0xCC, 0x66, 0x00);

    public override Color ToolStripDropDownBackground => Bg;
    public override Color ToolStripBorder => Border;
    public override Color ToolStripGradientBegin => Bg;
    public override Color ToolStripGradientMiddle => Bg;
    public override Color ToolStripGradientEnd => Bg;
    public override Color ToolStripPanelGradientBegin => Bg;
    public override Color ToolStripPanelGradientEnd => Bg;
    public override Color ToolStripContentPanelGradientBegin => Bg;
    public override Color ToolStripContentPanelGradientEnd => Bg;
    public override Color MenuStripGradientBegin => Bg;
    public override Color MenuStripGradientEnd => Bg;
    public override Color MenuBorder => Border;
    public override Color MenuItemBorder => Accent;
    public override Color MenuItemSelected => Accent;
    public override Color MenuItemSelectedGradientBegin => Accent;
    public override Color MenuItemSelectedGradientEnd => Accent;
    public override Color MenuItemPressedGradientBegin => Surface;
    public override Color MenuItemPressedGradientMiddle => Surface;
    public override Color MenuItemPressedGradientEnd => Surface;
    public override Color ImageMarginGradientBegin => Bg;
    public override Color ImageMarginGradientMiddle => Bg;
    public override Color ImageMarginGradientEnd => Bg;
    public override Color ImageMarginRevealedGradientBegin => Surface;
    public override Color ImageMarginRevealedGradientMiddle => Surface;
    public override Color ImageMarginRevealedGradientEnd => Surface;
    public override Color SeparatorDark => Border;
    public override Color SeparatorLight => Border;
    public override Color CheckBackground => Surface;
    public override Color CheckPressedBackground => Surface;
    public override Color CheckSelectedBackground => Surface;
    public override Color GripDark => Border;
    public override Color GripLight => Border;
    public override Color StatusStripBorder => Border;
    public override Color OverflowButtonGradientBegin => Surface;
    public override Color OverflowButtonGradientMiddle => Surface;
    public override Color OverflowButtonGradientEnd => Surface;
    public override Color RaftingContainerGradientBegin => Bg;
    public override Color RaftingContainerGradientEnd => Bg;
    public override Color StatusStripGradientBegin => Bg;
    public override Color StatusStripGradientEnd => Bg;
}
