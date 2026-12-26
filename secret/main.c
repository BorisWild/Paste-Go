#define _GNU_SOURCE
#include <gtk/gtk.h>
#include <gio/gunixfdlist.h>
#include <glib-unix.h>
#ifdef GDK_WINDOWING_X11
#include <gdk/gdkx.h>
#endif
#include <signal.h>
#include <stdlib.h>
#include <sys/stat.h>
#include "memory.h"
#include "guard.h"

#define LOGIN "org.freedesktop.login1"
#define MANAGER LOGIN ".Manager"
#define LOGIN_PATH "/org/freedesktop/login1"

static int inhibitor = -1;
static GtkWidget *dialog, *field, *save;
static gboolean typing, russian_layout;
static size_t position;
static guint deadline;

static void stop(int status) G_GNUC_NORETURN;
static void stop(int status) {
    if (!release_memory())
        status = EXIT_FAILURE;
    if (inhibitor >= 0 && close(inhibitor))
        status = EXIT_FAILURE;
    _exit(status);
}

static void prepare(GDBusProxy *proxy, const char *sender, const char *name, GVariant *args, gpointer data) {
    if (g_str_equal(name, "PrepareForSleep") || g_str_equal(name, "PrepareForShutdown")) {
        gboolean entering;
        g_variant_get(args, "(b)", &entering);
        if (entering)
            stop(0);
    }
}

static void disconnected(GDBusProxy *proxy, GParamSpec *property, gpointer data) {
    stop(1);
}

static void bus_closed(GDBusConnection *bus, gboolean remote, GError *error, gpointer data) {
    stop(1);
}

static gboolean idle_state(GDBusProxy *proxy, const char *name) {
    g_autoptr(GVariant) response = g_dbus_proxy_call_sync(proxy, "org.freedesktop.DBus.Properties.Get",
        g_variant_new("(ss)", MANAGER, name), G_DBUS_CALL_FLAGS_NONE, 1500, NULL, NULL);
    if (!response)
        return FALSE;
    g_autoptr(GVariant) value = NULL;
    g_variant_get(response, "(v)", &value);
    return value && g_variant_is_of_type(value, G_VARIANT_TYPE_BOOLEAN) &&
           !g_variant_get_boolean(value);
}

// Subscribe before taking the inhibitor. Keep the proxy alive for the process lifetime.
static gboolean protect_sleep(void) {
    GDBusProxy *proxy = g_dbus_proxy_new_for_bus_sync(G_BUS_TYPE_SYSTEM,
        G_DBUS_PROXY_FLAGS_DO_NOT_AUTO_START, NULL, LOGIN, LOGIN_PATH, MANAGER, NULL, NULL);
    if (!proxy)
        return FALSE;
    GDBusConnection *bus = g_dbus_proxy_get_connection(proxy);
    g_dbus_connection_set_exit_on_close(bus, FALSE);
    g_signal_connect(bus, "closed", G_CALLBACK(bus_closed), NULL);
    g_signal_connect(proxy, "notify::g-name-owner", G_CALLBACK(disconnected), NULL);
    g_signal_connect(proxy, "g-signal", G_CALLBACK(prepare), NULL);
    g_autoptr(GUnixFDList) fds = NULL;
    g_autoptr(GVariant) reply = g_dbus_proxy_call_with_unix_fd_list_sync(proxy, "Inhibit",
        g_variant_new("(ssss)", "sleep:shutdown", "PasteGo", "Clear session password", "delay"),
        G_DBUS_CALL_FLAGS_NONE, 2000, NULL, &fds, NULL, NULL);
    if (!reply || !fds || !g_variant_is_of_type(reply, G_VARIANT_TYPE("(h)")))
        return FALSE;
    gint handle;
    g_variant_get(reply, "(h)", &handle);
    inhibitor = g_unix_fd_list_get(fds, handle, NULL);
    return inhibitor >= 0 && idle_state(proxy, "PreparingForSleep") &&
           idle_state(proxy, "PreparingForShutdown");
}

// Only single-byte replies: 0=end, 1..185=key with optional Shift,
// 250=ready, 251=invalid layout, 252=empty, 253=editor opened.
static void reply_byte(guint8 value) {
    if (write(STDOUT_FILENO, &value, 1) != 1)
        stop(1);
}

static gboolean draw(GtkWidget *widget, cairo_t *cr) {
    GtkStyleContext *style = gtk_widget_get_style_context(widget);
    int w = gtk_widget_get_allocated_width(widget);
    int h = gtk_widget_get_allocated_height(widget);
    gtk_render_background(style, cr, 0, 0, w, h);
    gtk_render_frame(style, cr, 0, 0, w, h);
    GdkRGBA color;
    gtk_style_context_get_color(style, gtk_widget_get_state_flags(widget), &color);
    gdk_cairo_set_source_rgba(cr, &color);
    for (size_t i = 0; i < vault->draft.count && 14 + i * 10 < (size_t)w; i++) {
        cairo_arc(cr, 12 + i * 10, h / 2., 3, 0, 2 * G_PI);
        cairo_fill(cr);
    }
    return TRUE;
}

static void finish_edit(GtkDialog *window, int result, gpointer data) {
    if (result == GTK_RESPONSE_ACCEPT && vault->draft.count) {
        wipe(&vault->saved);
        memcpy(&vault->saved, &vault->draft, sizeof(Password));
    }
    wipe(&vault->draft);
    gtk_widget_destroy(dialog);
    dialog = field = save = NULL;
    reply_byte(vault->saved.count ? 250 : 252);
    if (!vault->saved.count)
        stop(0);
}

static gboolean key_press(GtkWidget *widget, GdkEventKey *event, gpointer data) {
    guint key = event->keyval;
    if (key == GDK_KEY_Escape || key == GDK_KEY_Tab || key == GDK_KEY_ISO_Left_Tab)
        return FALSE;
    if (event->state & (GDK_CONTROL_MASK | GDK_MOD1_MASK | GDK_SUPER_MASK | GDK_META_MASK))
        return TRUE;
    if (key == GDK_KEY_Return || key == GDK_KEY_KP_Enter) {
        if (gtk_widget_get_sensitive(save))
            gtk_dialog_response(GTK_DIALOG(dialog), GTK_RESPONSE_ACCEPT);
        return TRUE;
    }
    Password *p = &vault->draft;
    if (key == GDK_KEY_BackSpace) {
        if (p->count)
            explicit_bzero(&p->chars[--p->count], sizeof(gunichar));
    } else {
        gunichar ch = gdk_keyval_to_unicode(key);
        if (!g_unichar_isprint(ch))
            return TRUE;
        if (p->count == G_N_ELEMENTS(p->chars)) {
            gtk_widget_error_bell(widget);
            return TRUE;
        }
        p->chars[p->count++] = ch;
    }
    gtk_widget_set_sensitive(save, supports(p, FALSE) || supports(p, TRUE));
    gtk_widget_queue_draw(widget);
    return TRUE;
}

static gboolean focus_field(GtkWidget *widget, GdkEventButton *button, gpointer data) {
    gtk_widget_grab_focus(widget);
    return TRUE;
}

static void edit(gboolean ru) {
    dialog = gtk_dialog_new_with_buttons(ru ? "Пароль sudo" : "sudo password", NULL,
        GTK_DIALOG_MODAL, ru ? "Отмена" : "Cancel", GTK_RESPONSE_CANCEL,
        ru ? "Сохранить" : "Save", GTK_RESPONSE_ACCEPT, NULL);
    gtk_window_set_resizable(GTK_WINDOW(dialog), FALSE);
    GtkWidget *box = gtk_dialog_get_content_area(GTK_DIALOG(dialog));
    gtk_container_set_border_width(GTK_CONTAINER(box), 18);
    gtk_box_set_spacing(GTK_BOX(box), 12);
    // No GtkEntry, input method, text selection, drag target or accessible text.
    field = gtk_drawing_area_new();
    gtk_widget_set_can_focus(field, TRUE);
    gtk_widget_add_events(field, GDK_BUTTON_PRESS_MASK);
    gtk_style_context_add_class(gtk_widget_get_style_context(field), GTK_STYLE_CLASS_ENTRY);
    gtk_widget_set_size_request(field, 340, 38);
    gtk_container_add(GTK_CONTAINER(box), field);
    gtk_container_add(GTK_CONTAINER(box), gtk_label_new(ru ?
        "Пароль хранится в оперативной памяти\nдо блокировки экрана." :
        "The password stays in memory\nuntil the screen locks."));
    save = gtk_dialog_get_widget_for_response(GTK_DIALOG(dialog), GTK_RESPONSE_ACCEPT);
    gtk_widget_set_sensitive(save, FALSE);
    g_signal_connect(field, "draw", G_CALLBACK(draw), NULL);
    g_signal_connect(field, "button-press-event", G_CALLBACK(focus_field), NULL);
    g_signal_connect(field, "key-press-event", G_CALLBACK(key_press), NULL);
    g_signal_connect(dialog, "response", G_CALLBACK(finish_edit), NULL);
    gtk_widget_grab_focus(field);
    gtk_widget_show_all(dialog);
#ifdef GDK_WINDOWING_X11
    GdkWindow *surface = gtk_widget_get_window(dialog);
    if (GDK_IS_X11_WINDOW(surface))
        gtk_window_present_with_time(GTK_WINDOW(dialog), gdk_x11_get_server_time(surface));
    else
#endif
        gtk_window_present(GTK_WINDOW(dialog));
    reply_byte(253);
}

static gboolean expired(gpointer data) {
    stop(1);
}

static gboolean command(gint fd, GIOCondition condition, gpointer data) {
    guint8 op;
    if (condition & (G_IO_HUP | G_IO_ERR) || read(fd, &op, 1) != 1 || op == 'X')
        stop(0);
    if (deadline) {
        g_source_remove(deadline);
        deadline = 0;
    }
    if (dialog)
        stop(1);
    if (op == 'C') {
        typing = FALSE;
        position = 0;
        return G_SOURCE_CONTINUE;
    }
    if (typing && op != 'N')
        stop(1);
    switch (op) {
    case 'S': case 's': case 'M': case 'm':
        if ((op == 'M' || op == 'm') != (vault->saved.count != 0))
            stop(1);
        edit(g_ascii_islower(op));
        break;
    case '?':
        reply_byte(vault->saved.count ? 250 : 252);
        break;
    case 'U': case 'R':
        russian_layout = op == 'R';
        position = 0;
        typing = supports(&vault->saved, russian_layout);
        reply_byte(typing ? 250 : 251);
        break;
    case 'N':
        if (!typing)
            stop(1);
        if (position == vault->saved.count) {
            typing = FALSE;
            reply_byte(0);
        } else {
            reply_byte(key_code(vault->saved.chars[position++], russian_layout));
        }
        break;
    default:
        stop(1);
    }
    if (typing)
        deadline = g_timeout_add_seconds(5, expired, NULL);
    return G_SOURCE_CONTINUE;
}

int main(int argc, char **argv) {
    pid_t parent = getppid();
    struct stat input, output;
    if (parent <= 1 || prctl(PR_SET_PDEATHSIG, SIGKILL) || getppid() != parent ||
        fstat(0, &input) || fstat(1, &output) || !S_ISFIFO(input.st_mode) ||
        !S_ISFIFO(output.st_mode) || !single_instance() || !protect_memory())
        stop(1);
    signal(SIGPIPE, SIG_IGN);
    if (!gtk_init_check(&argc, &argv) || !protect_sleep() || !restrict_exec())
        stop(1);
    g_unix_fd_add(0, G_IO_IN | G_IO_HUP | G_IO_ERR, command, NULL);
    g_unix_fd_add(1, G_IO_HUP | G_IO_ERR, command, NULL);
    gtk_main();
    stop(0);
}
