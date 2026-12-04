#ifndef DICTOL_EDITABLE_REPLACEMENT_H
#define DICTOL_EDITABLE_REPLACEMENT_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

int dictol_mac_capture_editable_selection(uint8_t **output, size_t *output_length);
int dictol_mac_replace_editable_selection(const char *session_id,
                                          const char *translated_text,
                                          uint8_t **output,
                                          size_t *output_length);
int dictol_mac_release_editable_selection(const char *session_id);

#ifdef __cplusplus
}
#endif

#endif
