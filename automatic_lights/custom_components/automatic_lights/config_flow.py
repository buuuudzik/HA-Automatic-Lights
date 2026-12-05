"""UI setup and Supervisor discovery for Automatic Lights."""

import aiohttp
import voluptuous as vol

from homeassistant import config_entries

from .const import DOMAIN, SOCKET_DIRECTORY, SOCKET_NAME, UNIQUE_ID


class AutomaticLightsConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Configure the single local app bridge without credentials or YAML."""

    VERSION = 1

    async def _async_available(self):
        connector = aiohttp.UnixConnector(
            path=self.hass.config.path(SOCKET_DIRECTORY, SOCKET_NAME)
        )
        try:
            async with aiohttp.ClientSession(
                connector=connector, timeout=aiohttp.ClientTimeout(total=5)
            ) as session:
                async with session.get("http://localhost/health") as response:
                    return response.status == 200 and (await response.json()).get("service") == DOMAIN
        except (aiohttp.ClientError, TimeoutError, OSError, ValueError):
            return False

    async def _async_single_instance(self):
        await self.async_set_unique_id(UNIQUE_ID)
        self._abort_if_unique_id_configured()

    async def async_step_user(self, user_input=None):
        """Set up manually from Devices & services."""
        await self._async_single_instance()
        errors = {}
        if user_input is not None:
            if await self._async_available():
                return self.async_create_entry(title="Automatic Lights", data={})
            errors["base"] = "cannot_connect"
        return self.async_show_form(
            step_id="user", data_schema=vol.Schema({}), errors=errors
        )

    async def async_step_hassio(self, discovery_info):
        """Offer setup when the Supervisor discovers the local app."""
        await self._async_single_instance()
        self.context["title_placeholders"] = {"name": "Automatic Lights"}
        return await self.async_step_discovery_confirm()

    async def async_step_discovery_confirm(self, user_input=None):
        """Discovery always requires the user's confirmation."""
        errors = {}
        if user_input is not None:
            if await self._async_available():
                return self.async_create_entry(title="Automatic Lights", data={})
            errors["base"] = "cannot_connect"
        return self.async_show_form(
            step_id="discovery_confirm", data_schema=vol.Schema({}), errors=errors
        )

    async def async_step_import(self, user_input=None):
        """Migrate an existing YAML installation without editing its files."""
        await self._async_single_instance()
        return self.async_create_entry(title="Automatic Lights", data={})
