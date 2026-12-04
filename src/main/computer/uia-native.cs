// Windows yerel UI Automation (UIAutomationCore COM) için asgari interop.
// Yalnızca kullanılan vtable yuvaları gerçek imzalarla; aradakiler yer tutucudur (çağrılmaz).
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace CpUiaNative {
  [ComImport, Guid("352FFBA8-0973-437C-A61F-F64CAFD81DF9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomationCondition { }

  [ComImport, Guid("14314595-B4BC-4055-95F2-58F2E42C9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomationElementArray {
    int get_Length();
    IUIAutomationElement GetElement(int index);
  }

  [ComImport, Guid("D22108AA-8AC5-49A5-837B-37BBB3D7591E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomationElement {
    void SetFocus();
    void _GetRuntimeId();
    void _FindFirst();
    IUIAutomationElementArray FindAll(int scope, IUIAutomationCondition condition);
    void _FindFirstBuildCache();
    void _FindAllBuildCache();
    void _BuildUpdatedCache();
    [return: MarshalAs(UnmanagedType.Struct)] object GetCurrentPropertyValue(int propertyId);
    void _GetCurrentPropertyValueEx();
    void _GetCachedPropertyValue();
    void _GetCachedPropertyValueEx();
    void _GetCurrentPatternAs();
    void _GetCachedPatternAs();
    [return: MarshalAs(UnmanagedType.IUnknown)] object GetCurrentPattern(int patternId);
  }

  [ComImport, Guid("4042C624-389C-4AFC-A630-9DF854A541FC"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomationTreeWalker {
    void _GetParentElement();
    IUIAutomationElement GetFirstChildElement(IUIAutomationElement element);
    void _GetLastChildElement();
    IUIAutomationElement GetNextSiblingElement(IUIAutomationElement element);
  }

  [ComImport, Guid("30CBE57D-D9D0-452A-AB13-7AC5AC4825EE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomation {
    void _CompareElements();
    void _CompareRuntimeIds();
    IUIAutomationElement GetRootElement();
    IUIAutomationElement ElementFromHandle(IntPtr hwnd);
    void _ElementFromPoint();
    IUIAutomationElement GetFocusedElement();
    void _GetRootElementBuildCache();
    void _ElementFromHandleBuildCache();
    void _ElementFromPointBuildCache();
    void _GetFocusedElementBuildCache();
    void _CreateTreeWalker();
    IUIAutomationTreeWalker get_ControlViewWalker();
    void _get_ContentViewWalker();
    void _get_RawViewWalker();
    void _get_RawViewCondition();
    void _get_ControlViewCondition();
    void _get_ContentViewCondition();
    void _CreateCacheRequest();
    IUIAutomationCondition CreateTrueCondition();
  }

  [ComImport, Guid("FB377FBE-8EA6-46D5-9C73-6499642D3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomationInvokePattern { void Invoke(); }

  [ComImport, Guid("A94CD8B1-0844-4CD6-9D2D-640537AB39E9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomationValuePattern { void SetValue([MarshalAs(UnmanagedType.BStr)] string value); }

  [ComImport, Guid("94CF8058-9B8D-4AB9-8BFD-4CD0A33C8C70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomationTogglePattern { void Toggle(); }

  [ComImport, Guid("A8EFA66A-0FDA-421A-9194-38021F3578EA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomationSelectionItemPattern { void Select(); }

  [ComImport, Guid("619BE086-1F4E-4EE4-BAFA-210128738730"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IUIAutomationExpandCollapsePattern { void Expand(); }

  public static class Uia {
    public const int ScopeChildren = 2, ScopeDescendants = 4;
    public const int PBounds = 30001, PProcessId = 30002, PControlType = 30003, PName = 30005, PIsEnabled = 30010,
      PAutomationId = 30011, PClassName = 30012, PIsPassword = 30019, PHwnd = 30020, PIsOffscreen = 30022,
      PValue = 30045, PValueReadOnly = 30046,
      PHasInvoke = 30031, PHasValue = 30043, PHasToggle = 30041, PHasSelectionItem = 30036, PHasExpand = 30028;
    public const int PatInvoke = 10000, PatValue = 10002, PatExpand = 10005, PatSelectionItem = 10010, PatToggle = 10015;

    static readonly Dictionary<int, string> Types = new Dictionary<int, string> {
      {50000,"Button"},{50001,"Calendar"},{50002,"CheckBox"},{50003,"ComboBox"},{50004,"Edit"},{50005,"Hyperlink"},
      {50006,"Image"},{50007,"ListItem"},{50008,"List"},{50009,"Menu"},{50010,"MenuBar"},{50011,"MenuItem"},
      {50012,"ProgressBar"},{50013,"RadioButton"},{50014,"ScrollBar"},{50015,"Slider"},{50016,"Spinner"},
      {50017,"StatusBar"},{50018,"Tab"},{50019,"TabItem"},{50020,"Text"},{50021,"ToolBar"},{50022,"ToolTip"},
      {50023,"Tree"},{50024,"TreeItem"},{50025,"Custom"},{50026,"Group"},{50027,"Thumb"},{50028,"DataGrid"},
      {50029,"DataItem"},{50030,"Document"},{50031,"SplitButton"},{50032,"Window"},{50033,"Pane"},{50034,"Header"},
      {50035,"HeaderItem"},{50036,"Table"},{50037,"TitleBar"},{50038,"Separator"},{50039,"SemanticZoom"},{50040,"AppBar"}
    };

    static IUIAutomation _auto;
    public static IUIAutomation Auto {
      get {
        if (_auto == null) _auto = (IUIAutomation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("FF48DBA4-60EF-4201-AA87-54103EEF594E")));
        return _auto;
      }
    }

    static IUIAutomationElement E(object o) { return (IUIAutomationElement)o; }
    public static object Root() { return Auto.GetRootElement(); }
    public static object FromHandle(long hwnd) { return Auto.ElementFromHandle(new IntPtr(hwnd)); }
    public static object Focused() { try { return Auto.GetFocusedElement(); } catch { return null; } }
    public static void Focus(object e) { E(e).SetFocus(); }

    public static object Prop(object e, int id) { try { return E(e).GetCurrentPropertyValue(id); } catch { return null; } }
    public static string Str(object e, int id) { object v = Prop(e, id); return v == null ? "" : v.ToString(); }
    public static bool Bool(object e, int id) { object v = Prop(e, id); return v is bool && (bool)v; }
    public static int Int(object e, int id) { object v = Prop(e, id); return v is int ? (int)v : 0; }
    public static string TypeName(object e) { int t = Int(e, PControlType); string n; return Types.TryGetValue(t, out n) ? n : ("Tür" + t); }
    public static double[] Bounds(object e) { object v = Prop(e, PBounds); return v as double[]; }
    /// Öğe hâlâ erişilebilir mi (UIA_E_ELEMENTNOTAVAILABLE vb. hatalarda false)
    public static bool Alive(object e) { try { E(e).GetCurrentPropertyValue(PControlType); return true; } catch { return false; } }

    public static object[] Children(object e) { return Arr(E(e).FindAll(ScopeChildren, Auto.CreateTrueCondition())); }
    public static object[] Descendants(object e) { return Arr(E(e).FindAll(ScopeDescendants, Auto.CreateTrueCondition())); }
    static object[] Arr(IUIAutomationElementArray a) {
      if (a == null) return new object[0];
      int n = a.get_Length(); var r = new object[n];
      for (int i = 0; i < n; i++) r[i] = a.GetElement(i);
      return r;
    }
    public static object FirstChild(object e) { try { return Auto.get_ControlViewWalker().GetFirstChildElement(E(e)); } catch { return null; } }
    public static object NextSibling(object e) { try { return Auto.get_ControlViewWalker().GetNextSiblingElement(E(e)); } catch { return null; } }

    public static string[] Patterns(object e) {
      var l = new List<string>();
      if (Bool(e, PHasInvoke)) l.Add("Invoke");
      if (Bool(e, PHasValue)) l.Add("Value");
      if (Bool(e, PHasToggle)) l.Add("Toggle");
      if (Bool(e, PHasSelectionItem)) l.Add("SelectionItem");
      if (Bool(e, PHasExpand)) l.Add("ExpandCollapse");
      return l.ToArray();
    }

    /// Sırasıyla Invoke, Toggle, SelectionItem, ExpandCollapse dener; uygulanan eylemi döndürür (yoksa null).
    public static string Activate(object o) {
      var e = E(o);
      if (Bool(o, PHasInvoke)) { ((IUIAutomationInvokePattern)e.GetCurrentPattern(PatInvoke)).Invoke(); return "Invoke"; }
      if (Bool(o, PHasToggle)) { ((IUIAutomationTogglePattern)e.GetCurrentPattern(PatToggle)).Toggle(); return "Toggle"; }
      if (Bool(o, PHasSelectionItem)) { ((IUIAutomationSelectionItemPattern)e.GetCurrentPattern(PatSelectionItem)).Select(); return "Select"; }
      if (Bool(o, PHasExpand)) { ((IUIAutomationExpandCollapsePattern)e.GetCurrentPattern(PatExpand)).Expand(); return "Expand"; }
      return null;
    }

    public static bool SetValue(object o, string value) {
      if (!Bool(o, PHasValue)) return false;
      // WinForms TextBox'larda UIA ValuePattern.SetValue bazen odak olmadan çalışmaz;
      // önce odaklanıp sonra değer atamak "M" karakteri çiftlenmesi gibi sorunları önler.
      E(o).SetFocus();
      ((IUIAutomationValuePattern)E(o).GetCurrentPattern(PatValue)).SetValue(value);
      return true;
    }
  }
}
