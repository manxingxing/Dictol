#define NAPI_VERSION 8
#include <node_api.h>

#include <stdint.h>
#include <stdlib.h>
#include <string>
#include <cmath>
#include <vector>

#include "editable_replacement.h"

// The Objective-C bridge allocates a UTF-8 JSON buffer; the caller must free it.
extern "C" int dictol_read_mac_accessible_text(double x, double y, int include_context,
                                                 uint8_t **output, size_t *output_length);
extern "C" void dictol_free_mac_accessible_text(uint8_t *bytes);
extern "C" int dictol_read_mac_accessible_selection(const double *points, size_t point_count,
                                                    uint8_t **output, size_t *output_length);

enum class WorkKind {
    ReadText,
    ReadSelection,
    CaptureEditableSelection,
    ReplaceEditableSelection,
    ReleaseEditableSelection
};

// Shared by the N-API worker and its completion callback until the promise settles.
struct AccessibilityWork {
    napi_async_work work;
    napi_deferred deferred;
    WorkKind kind;
    double x;
    double y;
    bool include_context;
    std::vector<double> selection_points;
    std::string session_id;
    std::string translated_text;
    uint8_t *json;
    size_t json_length;
    int result;
};

static napi_value make_error(napi_env env, const char *message) {
    napi_value text;
    napi_value error;
    napi_create_string_utf8(env, message, NAPI_AUTO_LENGTH, &text);
    napi_create_error(env, nullptr, text, &error);
    return error;
}

static bool get_utf8_string(napi_env env, napi_value value, std::string *output) {
    napi_valuetype type;
    if (napi_typeof(env, value, &type) != napi_ok || type != napi_string) return false;
    size_t length = 0;
    if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) return false;
    std::string buffer(length + 1, '\0');
    size_t copied = 0;
    if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(), &copied) != napi_ok) {
        return false;
    }
    buffer.resize(copied);
    *output = std::move(buffer);
    return true;
}

// Run synchronous Accessibility calls on a worker without using JavaScript APIs.
static void execute_lookup(napi_env, void *data) {
    auto *work = static_cast<AccessibilityWork *>(data);
    switch (work->kind) {
        case WorkKind::ReadText:
            work->result = dictol_read_mac_accessible_text(
                work->x, work->y, work->include_context ? 1 : 0, &work->json, &work->json_length);
            break;
        case WorkKind::ReadSelection:
            work->result = dictol_read_mac_accessible_selection(
                work->selection_points.data(), work->selection_points.size() / 2,
                &work->json, &work->json_length);
            break;
        case WorkKind::CaptureEditableSelection:
            work->result = dictol_mac_capture_editable_selection(&work->json, &work->json_length);
            break;
        case WorkKind::ReplaceEditableSelection:
            work->result = dictol_mac_replace_editable_selection(
                work->session_id.c_str(), work->translated_text.c_str(),
                &work->json, &work->json_length);
            break;
        case WorkKind::ReleaseEditableSelection:
            work->result = dictol_mac_release_editable_selection(work->session_id.c_str());
            break;
    }
}

// Back on the JavaScript thread, parse the native JSON and settle the promise.
static void complete_lookup(napi_env env, napi_status status, void *data) {
    auto *work = static_cast<AccessibilityWork *>(data);
    if (work->kind == WorkKind::ReleaseEditableSelection) {
        if (status == napi_ok && work->result) {
            napi_value undefined_value;
            napi_get_undefined(env, &undefined_value);
            napi_resolve_deferred(env, work->deferred, undefined_value);
        } else {
            napi_reject_deferred(env, work->deferred, make_error(env, "macOS Accessibility release failed"));
        }
    } else if (status == napi_ok && work->result && work->json) {
        napi_value json_text;
        napi_value global;
        napi_value json;
        napi_value parse;
        napi_value result;
        napi_status parse_status = napi_create_string_utf8(
            env, reinterpret_cast<const char *>(work->json), work->json_length, &json_text);
        if (parse_status == napi_ok) parse_status = napi_get_global(env, &global);
        if (parse_status == napi_ok) parse_status = napi_get_named_property(env, global, "JSON", &json);
        if (parse_status == napi_ok) parse_status = napi_get_named_property(env, json, "parse", &parse);
        if (parse_status == napi_ok) {
            parse_status = napi_call_function(env, json, parse, 1, &json_text, &result);
        }
        if (parse_status == napi_ok) {
            napi_resolve_deferred(env, work->deferred, result);
        } else {
            napi_reject_deferred(env, work->deferred, make_error(env, "Invalid Accessibility result"));
        }
    } else {
        napi_reject_deferred(env, work->deferred,
                             make_error(env, status == napi_ok
                                 ? "macOS Accessibility lookup failed"
                                 : "macOS Accessibility lookup was cancelled"));
    }

    if (work->json) dictol_free_mac_accessible_text(work->json);
    napi_delete_async_work(env, work->work);
    delete work;
}

// Validate the JavaScript arguments before scheduling any native work.
static napi_value schedule_lookup(napi_env env, AccessibilityWork *work, const char *name) {
    napi_value promise;
    napi_value resource_name;
    napi_create_promise(env, &work->deferred, &promise);
    napi_create_string_utf8(env, name, NAPI_AUTO_LENGTH, &resource_name);
    napi_status result = napi_create_async_work(
        env, nullptr, resource_name, execute_lookup, complete_lookup, work, &work->work);
    if (result == napi_ok) result = napi_queue_async_work(env, work->work);
    if (result != napi_ok) {
        if (work->work) napi_delete_async_work(env, work->work);
        delete work;
        napi_throw_error(env, nullptr, "Could not schedule macOS Accessibility lookup");
        return nullptr;
    }
    return promise;
}

static napi_value read_accessible_text(napi_env env, napi_callback_info info) {
    size_t argc = 3;
    napi_value argv[3];
    if (napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 2) {
        napi_throw_type_error(env, nullptr, "readAccessibleText expects x, y, and optional includeContext");
        return nullptr;
    }

    auto *work = new AccessibilityWork{};
    work->kind = WorkKind::ReadText;
    napi_valuetype x_type;
    napi_valuetype y_type;
    napi_valuetype context_type;
    if (napi_typeof(env, argv[0], &x_type) != napi_ok || x_type != napi_number ||
        napi_typeof(env, argv[1], &y_type) != napi_ok || y_type != napi_number ||
        napi_get_value_double(env, argv[0], &work->x) != napi_ok ||
        napi_get_value_double(env, argv[1], &work->y) != napi_ok ||
        (argc == 3 && (napi_typeof(env, argv[2], &context_type) != napi_ok ||
         (context_type != napi_undefined && (context_type != napi_boolean ||
          napi_get_value_bool(env, argv[2], &work->include_context) != napi_ok))))) {
        delete work;
        napi_throw_type_error(env, nullptr, "readAccessibleText expects (number, number, boolean)");
        return nullptr;
    }

    return schedule_lookup(env, work, "readAccessibleText");
}

static napi_value read_accessible_selection(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value argv[1];
    if (napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok) return nullptr;
    auto *work = new AccessibilityWork{};
    work->kind = WorkKind::ReadSelection;
    if (argc != 0) {
        bool is_array = false;
        uint32_t length = 0;
        bool valid = napi_is_array(env, argv[0], &is_array) == napi_ok && is_array &&
            napi_get_array_length(env, argv[0], &length) == napi_ok && length <= 3;
        for (uint32_t index = 0; valid && index < length; index++) {
            napi_value point, x_value, y_value;
            double x, y;
            valid = napi_get_element(env, argv[0], index, &point) == napi_ok &&
                napi_get_named_property(env, point, "x", &x_value) == napi_ok &&
                napi_get_named_property(env, point, "y", &y_value) == napi_ok &&
                napi_get_value_double(env, x_value, &x) == napi_ok &&
                napi_get_value_double(env, y_value, &y) == napi_ok &&
                std::isfinite(x) && std::isfinite(y);
            if (valid) {
                work->selection_points.push_back(x);
                work->selection_points.push_back(y);
            }
        }
        if (!valid) {
            delete work;
            napi_throw_type_error(env, nullptr, "readAccessibleSelection expects up to three finite screen points");
            return nullptr;
        }
    }
    return schedule_lookup(env, work, "readAccessibleSelection");
}

static napi_value capture_editable_selection(napi_env env, napi_callback_info) {
    auto *work = new AccessibilityWork{};
    work->kind = WorkKind::CaptureEditableSelection;
    return schedule_lookup(env, work, "captureEditableSelection");
}

static napi_value replace_editable_selection(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value argv[2];
    if (napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 2) {
        napi_throw_type_error(env, nullptr, "replaceEditableSelection expects (sessionId, translatedText)");
        return nullptr;
    }
    auto *work = new AccessibilityWork{};
    work->kind = WorkKind::ReplaceEditableSelection;
    if (!get_utf8_string(env, argv[0], &work->session_id) ||
        !get_utf8_string(env, argv[1], &work->translated_text)) {
        delete work;
        napi_throw_type_error(env, nullptr, "replaceEditableSelection expects (string, string)");
        return nullptr;
    }
    return schedule_lookup(env, work, "replaceEditableSelection");
}

static napi_value release_editable_selection(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value argv[1];
    if (napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 1) {
        napi_throw_type_error(env, nullptr, "releaseEditableSelection expects (sessionId)");
        return nullptr;
    }
    auto *work = new AccessibilityWork{};
    work->kind = WorkKind::ReleaseEditableSelection;
    if (!get_utf8_string(env, argv[0], &work->session_id)) {
        delete work;
        napi_throw_type_error(env, nullptr, "releaseEditableSelection expects (string)");
        return nullptr;
    }
    return schedule_lookup(env, work, "releaseEditableSelection");
}

static napi_value initialize(napi_env env, napi_value exports) {
    napi_property_descriptor properties[] = {
        {"readAccessibleText", nullptr, read_accessible_text, nullptr, nullptr, nullptr,
         napi_default, nullptr},
        {"readAccessibleSelection", nullptr, read_accessible_selection, nullptr, nullptr, nullptr,
         napi_default, nullptr},
        {"captureEditableSelection", nullptr, capture_editable_selection, nullptr, nullptr, nullptr,
         napi_default, nullptr},
        {"replaceEditableSelection", nullptr, replace_editable_selection, nullptr, nullptr, nullptr,
         napi_default, nullptr},
        {"releaseEditableSelection", nullptr, release_editable_selection, nullptr, nullptr, nullptr,
         napi_default, nullptr}
    };
    napi_define_properties(env, exports, 5, properties);
    return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, initialize)
