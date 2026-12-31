# ProGuard / R8 rules for Device Connect Android
-keep class com.deviceconnect.mirror.network.** { *; }
-keep class com.deviceconnect.mirror.ui.views.** { *; }
-keepclassmembers class * extends android.view.View {
    public <init>(android.content.Context);
    public <init>(android.content.Context, android.util.AttributeSet);
    public <init>(android.content.Context, android.util.AttributeSet, int);
}
